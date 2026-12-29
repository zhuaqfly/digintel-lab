// 流式对话：组装分层上下文 → 调用模型 → SSE 推送 token → 落库消息与用量 → 自动提取评估结论（assessments 事件）
import { prisma } from '@digintel/db';
import type { ActivityDef } from '@digintel/core';
import { ApiError, handle, parseWith, readJson, toJson } from '@/lib/api';
import { autoExtractAssessments } from '@/lib/assessmentSync';
import { buildSystemPrompt } from '@/lib/context';
import { getEffectiveCatalog } from '@/lib/capabilities';
import { searchKnowledge } from '@/lib/kb/search';
import { enterpriseContextForProject } from '@/lib/ontology';
import { getProjectType, getRegistry } from '@/lib/registry';
import { requireProjectAccess } from '@/lib/rbac';
import { sseResponse } from '@/lib/sse';
import { streamChat, type ChatMessage } from '@/lib/llm/providers';
import { estimateCost } from '@/lib/llm/pricing';
import { getSettings, llmConfigFrom } from '@/lib/settings';
import { z } from 'zod';

const HISTORY_LIMIT = 20;

/** 阶段优先级：请求指定 > 对话绑定阶段 > 项目当前阶段 */
async function resolveStageKey(requested: string | undefined, conversationStageId: string | null, current: string | null): Promise<string> {
  if (requested) return requested;
  if (conversationStageId) {
    const s = await prisma.projectStage.findUnique({ where: { id: conversationStageId } });
    if (s) return s.stageKey;
  }
  return current ?? '';
}

const BodySchema = z.object({
  content: z.string().trim().min(1).max(20000),
  /** 覆盖上下文使用的阶段 / 活动；缺省取项目当前阶段 */
  stageKey: z.string().optional(),
  activityKey: z.string().nullable().optional(),
});

export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const conversation = await prisma.conversation.findUnique({ where: { id } });
  if (!conversation) throw new ApiError(404, 'CONVERSATION_NOT_FOUND', '对话不存在');
  const { user, project } = await requireProjectAccess(conversation.projectId, 'consultant');
  const body = parseWith(BodySchema, await readJson(req));

  const { registry } = await getRegistry();
  // 有效目录：目录 + 能力市场已发布快照（含本项目命中的灰度）
  const catalog = await getEffectiveCatalog(project.id);
  const type = getProjectType(registry, project.typeId);
  const stageKey = await resolveStageKey(body.stageKey, conversation.stageId, project.currentStageKey);
  const stage = await prisma.projectStage.findUnique({ where: { projectId_stageKey: { projectId: project.id, stageKey } } });
  if (!stage) throw new ApiError(422, 'STAGE_REQUIRED', '无法确定当前阶段，请先启动一个阶段或指定 stageKey');

  const definition = registry.stageDefinitions.get(stage.stageKey);
  const history = await prisma.message.findMany({
    where: { conversationId: id },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_LIMIT,
  });
  const messages: ChatMessage[] = [
    { role: 'system', content: '' }, // 占位，下面填充
    ...history.reverse().map((m) => ({ role: m.role as ChatMessage['role'], content: m.content })),
    { role: 'user', content: body.content },
  ];

  const settings = await getSettings();
  const config = llmConfigFrom(settings);
  // RAG：用用户消息检索全局 + 本项目知识，检索失败不阻断对话；混合检索的查询向量化用量记到当前用户
  const knowledge = await searchKnowledge({
    projectId: project.id,
    query: body.content,
    domainIds: [type.domain_id, ...type.secondary_domain_ids],
    userId: user.id,
  }).catch(() => []);
  // 项目关联企业时注入企业转型图（本体）摘要；加载失败不阻断对话
  const enterpriseContext = await enterpriseContextForProject(project.enterpriseId);
  const summary = buildSystemPrompt({
    registry,
    catalog,
    type,
    project,
    enterpriseContext,
    stage: {
      stageKey: stage.stageKey,
      purpose: definition?.purpose ?? '',
      activities: stage.activities as unknown as ActivityDef[],
      gates: stage.gates as unknown as { rule: string; severity: string }[],
      expectedDeliverables: stage.expectedDeliverables,
    },
    activityKey: body.activityKey ?? null,
    maxContextChars: config.maxContextChars,
    knowledge,
  });
  messages[0] = { role: 'system', content: summary.system };

  const userMessage = await prisma.message.create({
    data: { conversationId: id, role: 'user', userId: user.id, content: body.content, meta: toJson({ stageKey: stage.stageKey, activityKey: body.activityKey ?? null }) },
  });

  const started = Date.now();
  return sseResponse({
    signal: req.signal,
    run: async (send) => {
      const knowledgeMeta = summary.knowledge.map(({ id: kid, title, source }) => ({ id: kid, title, source }));
      send('meta', { messageId: userMessage.id, model: config.model, provider: config.provider, stageKey: stage.stageKey, skills: summary.skills, agents: summary.agents, knowledge: knowledgeMeta });
      const { text, usage, truncated } = await streamChat(config, messages, req.signal, {
        onToken: (t) => send('token', { text: t }),
      });
      // 推理模型把输出额度耗在「思考」上时正文为空：按失败处理而不是存一条空回复
      if (!text.trim()) throw new ApiError(502, 'EMPTY_REPLY', '模型没有返回正文（输出额度可能被思考占满或上限过小），请重试或在设置中调大「单次回复上限」');
      const assistant = await prisma.message.create({
        data: {
          conversationId: id,
          role: 'assistant',
          content: text,
          meta: toJson({ stageKey: stage.stageKey, activityKey: body.activityKey ?? null, skills: summary.skills, agents: summary.agents, knowledge: knowledgeMeta, usage, truncated: truncated || undefined }),
        },
      });
      await prisma.usageRecord.create({
        data: {
          projectId: project.id,
          userId: user.id,
          conversationId: id,
          purpose: 'chat',
          provider: config.provider,
          model: config.model,
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
          cost: estimateCost(config.model, usage, settings.llm.prices),
          latencyMs: Date.now() - started,
        },
      });
      send('done', { messageId: assistant.id, usage, cost: estimateCost(config.model, usage, settings.llm.prices), truncated: truncated || undefined });
      // 回复已推送给用户；随后在同一流里自动提取评估结论并同步企业图，结果以 assessments 事件告知前端（失败不影响对话，但前端要知道提取结束）
      try {
        send('assessments', await autoExtractAssessments(project.id, id, user.id));
      } catch (err) {
        const message = err instanceof Error ? err.message : '自动提取失败';
        console.error('[assessment:auto-extract]', message);
        send('assessments', { extracted: 0, skipped: 0, dropped: 0, error: message.slice(0, 200) });
      }
    },
  });
});

export const dynamic = 'force-dynamic';

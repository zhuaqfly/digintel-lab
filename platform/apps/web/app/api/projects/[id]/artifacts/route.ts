// 交付物：由对话生成（Markdown 正文 + IR），同标题自动递增版本
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { irFromMarkdown, irFromMessages, renderIrToMarkdown } from '@/lib/artifacts';
import { serializeArtifact } from '@/lib/dto';
import { syncProjectDeliverableNodes } from '@/lib/deliverableSync';
import { runQualityChecks } from '@/lib/quality';
import { requireProjectAccess } from '@/lib/rbac';
import { z } from 'zod';

const REVIEW_INCLUDE = { reviewer: { select: { name: true } }, _count: { select: { comments: true } } } as const;

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  await requireProjectAccess(id);
  const artifacts = await prisma.artifact.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, include: REVIEW_INCLUDE });
  return json({ artifacts: artifacts.map(serializeArtifact) });
});

const CreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  /** 二选一：从对话生成 */
  conversationId: z.string().optional(),
  /** 二选一：直接提供 Markdown 正文 */
  markdown: z.string().min(1).optional(),
  stageKey: z.string().optional(),
  /** 绑定的本体交付物节点 id（可选）：这份 Artifact 作为该交付物类型的实例 */
  deliverableId: z.string().optional(),
  /** 这份交付物定义了企业图谱中的哪些对象（节点 id，可选）：写 交付物 —specifies→ 对象 边 */
  specifiesIds: z.array(z.string().min(1)).max(50).optional(),
});

export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const { user, project } = await requireProjectAccess(id, 'consultant');
  const input = parseWith(CreateSchema, await readJson(req));
  if (!input.conversationId && !input.markdown) throw new ApiError(422, 'SOURCE_REQUIRED', '需提供 conversationId 或 markdown');

  let stageId: string | undefined;
  if (input.stageKey) {
    const stage = await prisma.projectStage.findUnique({ where: { projectId_stageKey: { projectId: id, stageKey: input.stageKey } } });
    if (!stage) throw new ApiError(404, 'STAGE_NOT_FOUND', '阶段不存在');
    stageId = stage.id;
  }
  if (input.deliverableId) {
    const node = await prisma.ontologyNode.findUnique({ where: { id: input.deliverableId } });
    if (!node || node.type !== 'deliverable') throw new ApiError(422, 'DELIVERABLE_NOT_FOUND', '交付物节点不存在');
  }

  const profile = project.clientProfile as Record<string, unknown>;
  const meta = {
    client: typeof profile.client === 'string' ? profile.client : undefined,
    project: project.name,
    date: new Date().toISOString().slice(0, 10),
    stage: input.stageKey,
  };

  let ir;
  let truncatedReplies = 0;
  if (input.conversationId) {
    const conversation = await prisma.conversation.findUnique({ where: { id: input.conversationId }, include: { messages: { orderBy: { createdAt: 'asc' } } } });
    if (!conversation || conversation.projectId !== id) throw new ApiError(404, 'CONVERSATION_NOT_FOUND', '对话不存在');
    if (!conversation.messages.some((m) => m.role === 'assistant')) throw new ApiError(422, 'CONVERSATION_EMPTY', '对话尚无助手回复，无法生成交付物');
    truncatedReplies = conversation.messages.filter((m) => m.role === 'assistant' && (m.meta as { truncated?: boolean } | null)?.truncated).length;
    ir = irFromMessages(input.title, conversation.messages, meta);
    stageId ??= conversation.stageId ?? undefined;
  } else {
    ir = irFromMarkdown(input.title, input.markdown!, meta);
  }

  const last = await prisma.artifact.findFirst({ where: { projectId: id, title: input.title }, orderBy: { version: 'desc' } });
  // 生成即检查（lint / 数字 / 证据），结果写入 Artifact.quality；问题随响应返回，不阻断生成
  const content = renderIrToMarkdown(ir);
  const issues = await runQualityChecks({ project: { id }, artifact: { id: '', title: input.title, content, ir, status: 'draft' }, tx: prisma });
  // 来源对话里有被输出上限截断的回复：交付物末尾可能不完整，提醒让模型「继续」后重新生成
  if (truncatedReplies > 0) issues.push({ severity: 'warn', code: 'source-truncated', message: `来源对话中有 ${truncatedReplies} 条回复因达到单次输出上限被截断，交付物可能不完整：请先在对话中发送「继续」补全，再重新生成本交付物` });
  // 入库与图谱同步在同一事务：企业图中建交付物实例节点并连 产出 / 定义 / 依赖 边
  const artifact = await prisma.$transaction(async (tx) => {
    const created = await tx.artifact.create({
      data: { projectId: id, stageId, title: input.title, kind: 'markdown', ir: toJson(ir), content, quality: toJson(issues), version: (last?.version ?? 0) + 1, createdById: user.id, deliverableId: input.deliverableId ?? null },
      include: REVIEW_INCLUDE,
    });
    await syncProjectDeliverableNodes(tx, project, input.specifiesIds ? { specifiesFor: { artifactId: created.id, ids: input.specifiesIds } } : {});
    await tx.auditLog.create({ data: { projectId: id, userId: user.id, action: 'artifact.create', target: created.id, detail: toJson({ stageKey: input.stageKey, deliverableId: input.deliverableId, specifiesIds: input.specifiesIds ?? [] }) } });
    return created;
  });
  return json({ artifact: serializeArtifact(artifact), warnings: issues }, { status: 201 });
});

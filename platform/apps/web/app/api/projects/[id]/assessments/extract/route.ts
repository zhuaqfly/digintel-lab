// 从对话中提取评估结论（模型 JSON 输出 → Assessment 草稿）
import { prisma } from '@digintel/db';
import { z } from 'zod';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { extractAssessments, upsertAssessments } from '@/lib/assessments';
import { EXISTING_SELECT, enterpriseOutcomeNames, linkMissingOutcomes, syncProjectAssessmentNodes } from '@/lib/assessmentSync';
import { serializeAssessment } from '@/lib/dto';
import { loadSchema, primaryMaturityModel } from '@/lib/ontology';
import { loadLlmConfig } from '@/lib/settings';
import { requireProjectAccess } from '@/lib/rbac';

const BodySchema = z.object({
  conversationId: z.string().min(1),
  /** 仅预览不落库 */
  dryRun: z.boolean().optional(),
});

export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const { user, project } = await requireProjectAccess(id, 'consultant');
  const body = parseWith(BodySchema, await readJson(req));

  const conversation = await prisma.conversation.findUnique({ where: { id: body.conversationId }, include: { stage: true } });
  if (!conversation || conversation.projectId !== id) throw new ApiError(404, 'CONVERSATION_NOT_FOUND', '对话不存在');
  const messages = await prisma.message.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: 'asc' }, select: { id: true, role: true, content: true } });
  if (!messages.length) throw new ApiError(422, 'NO_MESSAGES', '该对话还没有消息，无法提取评估结论');

  const started = Date.now();
  const config = await loadLlmConfig();
  // 关联企业的项目按主成熟度模型（数智化成熟度模型）的维度与等级提取
  const maturity = project.enterpriseId ? primaryMaturityModel(await loadSchema()) : undefined;
  const { rows, dropped, usage } = await extractAssessments(messages, req.signal, maturity);
  await prisma.usageRecord.create({
    data: { projectId: id, userId: user.id, conversationId: conversation.id, purpose: 'extract', provider: config.provider, model: config.model, promptTokens: usage.promptTokens, completionTokens: usage.completionTokens, latencyMs: Date.now() - started },
  });
  const existing = await prisma.assessment.findMany({ where: { projectId: id }, select: EXISTING_SELECT });
  const confirmed = new Set(existing.filter((a) => a.status === 'confirmed').map((a) => a.dimension));
  const apply = rows.filter((r) => !confirmed.has(r.dimension));
  // 本次没有新的评分结论时，仍为既有草稿结论补充成效关联
  const merged = body.dryRun ? apply : await linkMissingOutcomes(messages, existing, apply, await enterpriseOutcomeNames(project.enterpriseId), req.signal);
  if (body.dryRun) return json({ assessments: merged, extracted: merged.length, dropped });
  if (!merged.length) return json({ assessments: [], extracted: 0, dropped });

  const stageKey = conversation.stage?.stageKey ?? project.currentStageKey;
  const ids = await prisma.$transaction(async (tx) => {
    const result = await upsertAssessments(tx, id, merged, { stageKey });
    await syncProjectAssessmentNodes(tx, { id, enterpriseId: project.enterpriseId, engagementNodeId: project.engagementNodeId });
    await tx.auditLog.create({ data: { projectId: id, userId: user.id, action: 'assessment.extract', target: conversation.id, detail: { count: merged.length, dropped, stageKey } } });
    return result;
  });
  const saved = await prisma.assessment.findMany({ where: { id: { in: ids } }, include: { evidence: { orderBy: { createdAt: 'asc' } } } });
  return json({ assessments: saved.map(serializeAssessment), extracted: saved.length, dropped }, { status: 201 });
});

export const dynamic = 'force-dynamic';

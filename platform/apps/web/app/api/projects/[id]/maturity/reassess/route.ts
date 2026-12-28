// POST /api/projects/[id]/maturity/reassess { conversationId }：落地后复评 —— 从对话重新提取各维度评分，与调研阶段记录的基线逐维对比成熟度变化；
// 尚无基线时先把现有评估结论记为基线。新评分覆盖评估行（回到草稿，需重新确认）并同步企业图，复评结果写到咨询项目节点 attrs.maturityCurrent
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { extractAssessments, upsertAssessments } from '@/lib/assessments';
import { EXISTING_SELECT, enterpriseOutcomeNames, linkMissingOutcomes, syncProjectAssessmentNodes } from '@/lib/assessmentSync';
import { captureMaturityBaseline, currentRows, readMaturityComparison, saveMaturityCurrent } from '@/lib/maturity';
import { loadSchema, primaryMaturityModel } from '@/lib/ontology';
import { requireProjectAccess } from '@/lib/rbac';
import { z } from 'zod';

const BodySchema = z.object({ conversationId: z.string().min(1) });

export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const { user, project } = await requireProjectAccess(id, 'consultant');
  const { conversationId } = parseWith(BodySchema, await readJson(req));
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { id: true, projectId: true, stageId: true } });
  if (!conversation || conversation.projectId !== id) throw new ApiError(404, 'CONVERSATION_NOT_FOUND', '对话不存在');
  const messages = await prisma.message.findMany({ where: { conversationId }, orderBy: { createdAt: 'asc' }, select: { id: true, role: true, content: true } });
  if (!messages.some((m) => m.role === 'assistant')) throw new ApiError(422, 'CONVERSATION_EMPTY', '对话尚无助手回复，无法复评');
  const maturity = project.enterpriseId ? primaryMaturityModel(await loadSchema()) : undefined;
  const signal = AbortSignal.timeout(120_000);
  const { rows, dropped } = await extractAssessments(messages, signal, maturity);
  if (!rows.length) throw new ApiError(422, 'NO_ASSESSMENT', '未能从对话中提取到评估结论');
  // 成效关联沿用对话后的自动提取逻辑（只补没有成效的结论）
  const existing = await prisma.assessment.findMany({ where: { projectId: id }, select: EXISTING_SELECT });
  const merged = await linkMissingOutcomes(messages, existing, rows, await enterpriseOutcomeNames(project.enterpriseId), signal);
  const stageKey = conversation.stageId ? (await prisma.projectStage.findUnique({ where: { id: conversation.stageId }, select: { stageKey: true } }))?.stageKey : undefined;
  const reassessed = await prisma.$transaction(async (tx) => {
    const node = project.engagementNodeId ? await tx.ontologyNode.findUnique({ where: { id: project.engagementNodeId }, select: { attrs: true } }) : null;
    // 尚无基线（调研阶段完成时尚无评估结论）：先把现有结论记为基线
    const baseline = readMaturityComparison(node?.attrs).baseline ?? (await captureMaturityBaseline(tx, project));
    const apply = merged.map((r) => ({ ...r, stageKey, status: 'draft' as const, revisionReason: '落地后复评' }));
    await upsertAssessments(tx, id, apply, { stageKey });
    const current = currentRows(
      merged.map((r) => ({ dimension: r.dimension, score: r.score, level: r.level })),
      baseline,
    );
    if (project.engagementNodeId) await saveMaturityCurrent(tx, project.engagementNodeId, current);
    await syncProjectAssessmentNodes(tx, project);
    await tx.auditLog.create({ data: { projectId: id, userId: user.id, action: 'assessment.reassess', target: conversationId, detail: toJson({ count: merged.length, dropped, delta: current.delta }) } });
    return current;
  });
  return json({ current: reassessed, dropped }, { status: 201 });
});

import { prisma } from '@digintel/db';
import { handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { AssessmentInputSchema, upsertAssessments } from '@/lib/assessments';
import { syncProjectAssessmentNodes } from '@/lib/assessmentSync';
import { serializeAssessment } from '@/lib/dto';
import { requireProjectAccess } from '@/lib/rbac';

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  await requireProjectAccess(id);
  const rows = await prisma.assessment.findMany({ where: { projectId: id }, include: { evidence: { orderBy: { createdAt: 'asc' } } }, orderBy: { updatedAt: 'desc' } });
  return json({ assessments: rows.map(serializeAssessment) });
});

/** 新增 / 按维度覆盖（已确认须带 revisionReason） */
export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const { user, project } = await requireProjectAccess(id, 'consultant');
  const body = parseWith(AssessmentInputSchema, await readJson(req));
  const ids = await prisma.$transaction(async (tx) => {
    const result = await upsertAssessments(tx, id, [body], { stageKey: project.currentStageKey });
    await syncProjectAssessmentNodes(tx, project);
    await tx.auditLog.create({ data: { projectId: id, userId: user.id, action: 'assessment.upsert', target: body.dimension, detail: toJson({ score: body.score, level: body.level, status: body.status ?? 'draft' }) } });
    return result;
  });
  const row = await prisma.assessment.findUniqueOrThrow({ where: { id: ids[0] }, include: { evidence: true } });
  return json({ assessment: serializeAssessment(row) }, { status: 201 });
});

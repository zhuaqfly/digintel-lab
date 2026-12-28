// 修正 / 确认评估结论：修改已确认结论必须带 revisionReason（422），修正后回到 draft
import { prisma } from '@digintel/db';
import { z } from 'zod';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { upsertAssessments } from '@/lib/assessments';
import { syncProjectAssessmentNodes } from '@/lib/assessmentSync';
import { serializeAssessment } from '@/lib/dto';
import { requireProjectAccess } from '@/lib/rbac';

const PatchSchema = z.object({
  score: z.number().min(1).max(5).optional(),
  level: z.string().trim().min(1).max(50).optional(),
  note: z.string().trim().max(1000).nullable().optional(),
  status: z.enum(['draft', 'confirmed']).optional(),
  revisionReason: z.string().trim().max(500).optional(),
});

export const PATCH = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const existing = await prisma.assessment.findUnique({ where: { id } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', '评估结论不存在');
  const { user } = await requireProjectAccess(existing.projectId, 'consultant');
  const body = parseWith(PatchSchema, await readJson(req));

  const row = await prisma.$transaction(async (tx) => {
    await upsertAssessments(
      tx,
      existing.projectId,
      [
        {
          dimension: existing.dimension,
          score: body.score ?? existing.score,
          level: body.level ?? existing.level,
          note: body.note === undefined ? existing.note ?? undefined : body.note ?? undefined,
          outcomes: existing.outcomes,
          status: body.status,
          revisionReason: body.revisionReason,
          evidence: [],
        },
      ],
      { stageKey: existing.stageKey },
    );
    if (body.note === null) await tx.assessment.update({ where: { id }, data: { note: null } });
    const project = await tx.project.findUniqueOrThrow({ where: { id: existing.projectId }, select: { id: true, enterpriseId: true, engagementNodeId: true } });
    await syncProjectAssessmentNodes(tx, project);
    await tx.auditLog.create({
      data: { projectId: existing.projectId, userId: user.id, action: 'assessment.revise', target: id, detail: toJson({ ...body, dimension: existing.dimension }) },
    });
    return tx.assessment.findUniqueOrThrow({ where: { id }, include: { evidence: { orderBy: { createdAt: 'asc' } } } });
  });
  return json({ assessment: serializeAssessment(row) });
});

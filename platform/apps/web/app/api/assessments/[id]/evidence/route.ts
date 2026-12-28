import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { EvidenceInputSchema } from '@/lib/assessments';
import { requireProjectAccess } from '@/lib/rbac';

export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const assessment = await prisma.assessment.findUnique({ where: { id } });
  if (!assessment) throw new ApiError(404, 'NOT_FOUND', '评估结论不存在');
  await requireProjectAccess(assessment.projectId, 'consultant');
  const body = parseWith(EvidenceInputSchema, await readJson(req));
  const evidence = await prisma.evidence.create({ data: { assessmentId: id, kind: body.kind, ref: body.ref ?? '', snippet: body.snippet } });
  return json({ evidence }, { status: 201 });
});

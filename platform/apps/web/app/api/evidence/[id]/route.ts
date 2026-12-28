import { prisma } from '@digintel/db';
import { ApiError, handle, json } from '@/lib/api';
import { requireProjectAccess } from '@/lib/rbac';

export const DELETE = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const evidence = await prisma.evidence.findUnique({ where: { id }, include: { assessment: { select: { projectId: true } } } });
  if (!evidence) throw new ApiError(404, 'NOT_FOUND', '证据不存在');
  await requireProjectAccess(evidence.assessment.projectId, 'consultant');
  await prisma.evidence.delete({ where: { id } });
  return json({ ok: true });
});

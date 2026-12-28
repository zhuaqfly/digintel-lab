// 客户确认交付物：仅已审批交付物；记录 clientConfirmedAt / By 与审计日志
import { prisma } from '@digintel/db';
import { ApiError, handle, json, toJson } from '@/lib/api';
import { canConfirmArtifact } from '@/lib/portal';
import { requirePortalAccess } from '@/lib/rbac';

export const POST = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const artifact = await prisma.artifact.findUnique({ where: { id } });
  if (!artifact) throw new ApiError(404, 'ARTIFACT_NOT_FOUND', '交付物不存在');
  const { user, project } = await requirePortalAccess(artifact.projectId);
  if (!canConfirmArtifact(artifact.status)) throw new ApiError(422, 'NOT_APPROVED', '仅已审批的交付物可以确认');

  const updated = await prisma.$transaction(async (tx) => {
    const a = await tx.artifact.update({ where: { id }, data: { clientConfirmedAt: new Date(), clientConfirmedById: user.id } });
    await tx.auditLog.create({ data: { userId: user.id, projectId: project.id, action: 'portal.confirm_artifact', target: `artifact:${id}`, detail: toJson({ title: artifact.title, version: artifact.version }) } });
    return a;
  });
  return json({ artifact: { id: updated.id, status: updated.status, clientConfirmedAt: updated.clientConfirmedAt, clientConfirmedById: updated.clientConfirmedById } });
});

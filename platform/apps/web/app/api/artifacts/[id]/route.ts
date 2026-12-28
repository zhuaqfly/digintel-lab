// 删除交付物：仅 draft / rejected 且为创建者 / 项目负责人 / 管理员（否则 403 / 409）；批注随交付物级联删除，企业图中的交付物实例节点随同步释放
import { prisma } from '@digintel/db';
import { ApiError, handle, json, toJson } from '@/lib/api';
import { syncProjectDeliverableNodes } from '@/lib/deliverableSync';
import { artifactDeletionProblem } from '@/lib/review';
import { requireProjectAccess } from '@/lib/rbac';

export const DELETE = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const artifact = await prisma.artifact.findUnique({ where: { id } });
  if (!artifact) throw new ApiError(404, 'ARTIFACT_NOT_FOUND', '交付物不存在');
  const access = await requireProjectAccess(artifact.projectId);
  const problem = artifactDeletionProblem(artifact.status, { isCreator: artifact.createdById === access.user.id, role: access.role, isAdmin: access.user.isAdmin });
  if (problem) throw new ApiError(problem.code === 'FORBIDDEN' ? 403 : 409, problem.code, problem.message);

  await prisma.$transaction(async (tx) => {
    await tx.auditLog.create({
      data: {
        projectId: artifact.projectId,
        userId: access.user.id,
        action: 'artifact.delete',
        target: id,
        detail: toJson({ id, title: artifact.title, projectId: artifact.projectId }),
      },
    });
    // 批注（ArtifactComment）随交付物级联删除
    await tx.artifact.delete({ where: { id } });
    // 企业图中对应的交付物实例节点随同步释放
    await syncProjectDeliverableNodes(tx, access.project);
  });
  return json({ ok: true });
});

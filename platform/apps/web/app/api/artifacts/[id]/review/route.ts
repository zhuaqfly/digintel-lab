// 交付物评审：submit（顾问）/ approve | reject（经理，可附意见）；审批写 AuditLog，意见同步到批注线程
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { serializeArtifact } from '@/lib/dto';
import { syncProjectDeliverableNodes } from '@/lib/deliverableSync';
import { nextArtifactStatus } from '@/lib/review';
import { requireProjectAccess } from '@/lib/rbac';
import { z } from 'zod';

const BodySchema = z.object({
  action: z.enum(['submit', 'approve', 'reject']),
  comment: z.string().trim().max(2000).optional(),
});

export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const artifact = await prisma.artifact.findUnique({ where: { id } });
  if (!artifact) throw new ApiError(404, 'ARTIFACT_NOT_FOUND', '交付物不存在');
  const access = await requireProjectAccess(artifact.projectId);
  const input = parseWith(BodySchema, await readJson(req));
  // 管理员非成员时 role 为 null，按 owner 处理
  const role = access.user.isAdmin ? (access.role ?? 'owner') : access.role;
  const next = nextArtifactStatus(artifact.status, input.action, role);

  const reviewing = input.action !== 'submit';
  const comment = input.comment?.trim() || null;
  const updated = await prisma.$transaction(async (tx) => {
    const a = await tx.artifact.update({
      where: { id },
      data: {
        status: next,
        submittedAt: reviewing ? artifact.submittedAt : new Date(),
        // 提交时清空上一轮审批记录；审批时写入本轮决定
        reviewedById: reviewing ? access.user.id : null,
        reviewedAt: reviewing ? new Date() : null,
        reviewComment: reviewing ? comment : null,
      },
      include: { reviewer: { select: { name: true } }, _count: { select: { comments: true } } },
    });
    if (reviewing && comment) {
      await tx.artifactComment.create({ data: { artifactId: id, authorId: access.user.id, content: comment } });
    }
    // 评审状态变化同步到企业图中的交付物实例节点（approved → confirmed）
    await syncProjectDeliverableNodes(tx, access.project);
    await tx.auditLog.create({
      data: {
        projectId: artifact.projectId,
        userId: access.user.id,
        action: 'artifact.review',
        target: id,
        detail: toJson({ action: input.action, from: artifact.status, to: next, comment }),
      },
    });
    return a;
  });
  return json({ artifact: serializeArtifact(updated) });
});

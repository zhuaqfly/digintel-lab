// 删除知识条目：仅允许删除项目资料类条目（manager 及以上）；全局方法论 / 案例库不可删除
import { prisma } from '@digintel/db';
import { ApiError, handle, json } from '@/lib/api';
import { requireProjectAccess } from '@/lib/rbac';

export const DELETE = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const item = await prisma.knowledgeItem.findUnique({ where: { id } });
  if (!item) throw new ApiError(404, 'NOT_FOUND', '知识条目不存在');
  if (!item.projectId || item.kind !== 'document') throw new ApiError(403, 'GLOBAL_ITEM', '全局知识条目不可删除');
  await requireProjectAccess(item.projectId, 'manager');
  await prisma.knowledgeItem.delete({ where: { id } });
  return json({ ok: true });
});

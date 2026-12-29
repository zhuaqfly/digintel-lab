// 重新解析并入库一份资料（解析失败重试 / 脱敏规则更新后单份重建）；项目成员即可；向量化用量记到操作用户
import { prisma } from '@digintel/db';
import { ApiError, handle, json } from '@/lib/api';
import { indexDocument } from '@/lib/kb/indexer';
import { requireProjectAccess } from '@/lib/rbac';

export const POST = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const doc = await prisma.document.findUnique({ where: { id } });
  if (!doc) throw new ApiError(404, 'DOCUMENT_NOT_FOUND', '资料不存在');
  const { user } = await requireProjectAccess(doc.projectId, 'consultant');
  return json({ document: await indexDocument(doc, { userId: user.id }) });
});

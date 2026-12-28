// 重建单个知识条目（仅管理员）：按来源重新解析 / 读取并强制重建分块；记审计日志 knowledge.reindex_item
import { prisma } from '@digintel/db';
import { ApiError, handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { reindexKnowledgeItem } from '@/lib/kb/indexer';

export const POST = handle(async (_req, ctx) => {
  const admin = await requireAdmin();
  const { id } = await ctx.params;
  const item = await prisma.knowledgeItem.findUnique({ where: { id } });
  if (!item) throw new ApiError(404, 'KNOWLEDGE_ITEM_NOT_FOUND', '知识条目不存在或已删除');
  const result = await reindexKnowledgeItem(item);
  const chunks = await prisma.knowledgeChunk.count({ where: { itemId: result.item.id } });
  await prisma.auditLog.create({ data: { userId: admin.id, action: 'knowledge.reindex_item', target: item.id, detail: { source: item.source, kind: item.kind, title: item.title, chunks, parseStatus: result.parseStatus, parseError: result.parseError } } });
  return json({ ok: true, id: result.item.id, title: result.item.title, chunks, parseStatus: result.parseStatus, parseError: result.parseError });
});

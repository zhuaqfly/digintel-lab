// 重建单个知识条目（仅管理员）：按来源重新解析 / 读取并强制重建分块；全局条目（参与全局检索）重建后自动重跑检索回归；记审计日志 knowledge.reindex_item
import { prisma } from '@digintel/db';
import { ApiError, handle, json, toJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { reindexKnowledgeItem } from '@/lib/kb/indexer';
import { rerunRetrievalEval } from '@/lib/evals';

export const POST = handle(async (_req, ctx) => {
  const admin = await requireAdmin();
  const { id } = await ctx.params;
  const item = await prisma.knowledgeItem.findUnique({ where: { id } });
  if (!item) throw new ApiError(404, 'KNOWLEDGE_ITEM_NOT_FOUND', '知识条目不存在或已删除');
  const result = await reindexKnowledgeItem(item);
  const chunks = await prisma.knowledgeChunk.count({ where: { itemId: result.item.id } });
  // 项目资料（projectId 非空）不参与全局检索，不影响检索回归；全局条目重建后自动重跑（失败时 status = error 并带原因，门禁保持阻断）
  const retrievalEval = result.item.projectId === null ? await rerunRetrievalEval() : null;
  await prisma.auditLog.create({ data: { userId: admin.id, action: 'knowledge.reindex_item', target: item.id, detail: toJson({ source: item.source, kind: item.kind, title: item.title, chunks, parseStatus: result.parseStatus, parseError: result.parseError, retrievalEval }) } });
  return json({ ok: true, id: result.item.id, title: result.item.title, chunks, parseStatus: result.parseStatus, parseError: result.parseError, retrievalEval });
});

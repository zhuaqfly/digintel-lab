// 清理失效知识条目（仅管理员）：删除来源已不在能力目录 / 知识库文件中的全局条目与对应资料已不存在的条目；随后自动重跑检索回归（被删条目若曾命中会阻断门禁）；记审计日志 knowledge.prune_orphans
import { prisma } from '@digintel/db';
import { handle, json, toJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { pruneStaleKnowledgeItems } from '@/lib/kb/indexer';
import { rerunRetrievalEval } from '@/lib/evals';
import { getRegistry } from '@/lib/registry';

export const POST = handle(async () => {
  const admin = await requireAdmin();
  const { catalog } = await getRegistry();
  const stats = await pruneStaleKnowledgeItems(catalog);
  // 清理后自动重跑检索回归（失败时 retrievalEval.status = error 并带原因，门禁保持阻断）
  const retrievalEval = await rerunRetrievalEval();
  await prisma.auditLog.create({ data: { userId: admin.id, action: 'knowledge.prune_orphans', target: 'knowledge-items', detail: toJson({ ...stats, retrievalEval }) } });
  return json({ ok: true, ...stats, retrievalEval });
});

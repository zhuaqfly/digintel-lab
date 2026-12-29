// 清理失效知识条目（仅管理员）：删除来源已不在能力目录 / 知识库文件中的全局条目与对应资料已不存在的条目；记审计日志 knowledge.prune_orphans
import { prisma } from '@digintel/db';
import { handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { pruneStaleKnowledgeItems } from '@/lib/kb/indexer';
import { getRegistry } from '@/lib/registry';

export const POST = handle(async () => {
  const admin = await requireAdmin();
  const { catalog } = await getRegistry();
  const stats = await pruneStaleKnowledgeItems(catalog);
  await prisma.auditLog.create({ data: { userId: admin.id, action: 'knowledge.prune_orphans', target: 'knowledge-items', detail: stats } });
  return json({ ok: true, ...stats });
});

// 知识库重建（仅管理员）：按当前脱敏设置重新解析并入库全部项目资料；脱敏规则变更或存量资料未脱敏时使用
import { prisma } from '@digintel/db';
import { handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { reindexAllDocuments } from '@/lib/kb/indexer';

export const POST = handle(async () => {
  const admin = await requireAdmin();
  const stats = await reindexAllDocuments();
  await prisma.auditLog.create({ data: { userId: admin.id, action: 'knowledge.reindex', target: 'documents', detail: stats } });
  return json({ ok: true, ...stats });
});

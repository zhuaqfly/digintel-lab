// 向量化（仅管理员）：GET 覆盖状态（已向量化 / 总块数）；POST 为缺向量 / 模型已变更的分块重新向量化并自动重跑检索回归（同步执行，块数多时耗时较长）；用量记到操作的管理员
import { handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { backfillAndReevaluate, embeddingStatus } from '@/lib/kb/vectors';

export const dynamic = 'force-dynamic';

export const GET = handle(async () => {
  await requireAdmin();
  return json(await embeddingStatus());
});

export const POST = handle(async () => {
  const admin = await requireAdmin();
  return json(await backfillAndReevaluate(admin.id));
});

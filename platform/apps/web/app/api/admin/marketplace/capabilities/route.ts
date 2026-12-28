// 能力市场：目录 skills + agents 的发布状态（仅管理员）
import { handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { listCapabilities } from '@/lib/marketplace';

export const dynamic = 'force-dynamic';

export const GET = handle(async () => {
  await requireAdmin();
  const capabilities = await listCapabilities();
  return json({ capabilities });
});

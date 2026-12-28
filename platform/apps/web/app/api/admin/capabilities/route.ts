// 能力目录：Skill / Agent 的阶段 × 专业域归属、引用关系与评测覆盖；仅管理员
import { handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { buildCapabilityCatalog } from '@/lib/capability-catalog';

export const GET = handle(async () => {
  await requireAdmin();
  return json(await buildCapabilityCatalog());
});

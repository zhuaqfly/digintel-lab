// 客户门户项目详情：仅已审批交付物 + 阶段状态 + 资料
import { ApiError, handle, json } from '@/lib/api';
import { portalProjectDetail } from '@/lib/portal';
import { requirePortalAccess } from '@/lib/rbac';
import { getRegistry } from '@/lib/registry';

export const dynamic = 'force-dynamic';

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  await requirePortalAccess(id);
  const { registry } = await getRegistry();
  const detail = await portalProjectDetail(id, (key) => registry.stageDefinitions.get(key)?.name ?? key);
  if (!detail) throw new ApiError(404, 'NOT_FOUND', '项目不存在');
  return json(detail);
});

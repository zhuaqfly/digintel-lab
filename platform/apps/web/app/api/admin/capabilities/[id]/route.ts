// 能力详情：SKILL.md / AGENT.md 正文与输入输出（列表接口不含正文）；仅管理员
import { ApiError, handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { loadCapabilityDetail } from '@/lib/capability-catalog';

export const GET = handle(async (req, { params }) => {
  await requireAdmin();
  const { id } = await params;
  const kind = new URL(req.url).searchParams.get('kind') === 'agent' ? 'agent' : 'skill';
  const detail = await loadCapabilityDetail(kind, id);
  if (!detail) throw new ApiError(404, 'CAPABILITY_NOT_FOUND', '能力不存在');
  return json(detail);
});

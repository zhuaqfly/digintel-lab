// 知识检索：GET /api/projects/[id]/knowledge?q=
import { handle, json } from '@/lib/api';
import { searchKnowledge } from '@/lib/kb/search';
import { getProjectType, getRegistry } from '@/lib/registry';
import { requireProjectAccess } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

export const GET = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const { user, project } = await requireProjectAccess(id, 'viewer');
  const q = new URL(req.url).searchParams.get('q')?.trim() ?? '';
  if (!q) return json({ items: [] });
  const { registry } = await getRegistry();
  const type = getProjectType(registry, project.typeId);
  const items = await searchKnowledge({ projectId: id, query: q, domainIds: [type.domain_id, ...type.secondary_domain_ids], userId: user.id });
  return json({ items });
});

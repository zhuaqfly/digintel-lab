import { ApiError, handle, json } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { domainName, getProjectType, getRegistry } from '@/lib/registry';
import { evaluateProjectTypeGate } from '@/lib/project-type-gate';
import { buildStageSnapshots } from '@/lib/stages';

export const GET = handle(async (_req, ctx) => {
  await requireUser();
  const { id } = await ctx.params;
  const { registry } = await getRegistry();
  const type = registry.projectTypes.get(id);
  if (!type) throw new ApiError(404, 'NOT_FOUND', '项目类型不存在');

  return json({
    type: {      id: type.id,
      name: type.name,
      engagementModel: type.engagement_model,
      domain: { id: type.domain_id, name: domainName(registry, type.domain_id) },
      secondaryDomains: type.secondary_domain_ids.map((d) => ({ id: d, name: domainName(registry, d) })),
      lifecycle: type.lifecycle_template_id,
      typicalScope: type.typical_scope ?? '',
      defaultRoles: type.default_roles,
      deliverablePackIds: type.deliverable_pack_ids,
      version: type.version,
    },
    gate: await evaluateProjectTypeGate(registry, type),
    stages: buildStageSnapshots(registry, getProjectType(registry, id)).map((s) => ({
      ...s,
      name: registry.stageDefinitions.get(s.stageKey)?.name ?? s.stageKey,
      purpose: registry.stageDefinitions.get(s.stageKey)?.purpose ?? '',
    })),
  });
});

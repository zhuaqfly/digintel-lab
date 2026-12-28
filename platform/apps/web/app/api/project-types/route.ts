import { json } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { evaluateProjectTypeGate, loadGateContext } from '@/lib/project-type-gate';
import { domainName, getRegistry } from '@/lib/registry';

export const GET = async () => {
  await requireUser();
  const { registry } = await getRegistry();
  const ctx = await loadGateContext();
  const active = [...registry.projectTypes.values()].filter((t) => t.status === 'active').sort((a, b) => a.id.localeCompare(b.id));
  const gates = await Promise.all(active.map((t) => evaluateProjectTypeGate(registry, t, ctx)));
  const types = active.map((t, i) => ({
    id: t.id,
    name: t.name,
    engagementModel: t.engagement_model,
    domain: { id: t.domain_id, name: domainName(registry, t.domain_id), sortOrder: registry.domains.get(t.domain_id)?.sort_order },
    secondaryDomains: t.secondary_domain_ids.map((id) => ({ id, name: domainName(registry, id) })),
    lifecycle: t.lifecycle_template_id,
    typicalScope: t.typical_scope ?? '',
    stagesCount: registry.lifecycles.get(`${t.lifecycle_template_id.id}@${t.lifecycle_template_id.version}`)?.stages.length ?? 0,
    version: t.version,
    /** 模板门禁：hint Skill 评测未全部通过时不能基于该类型启动项目 */
    gate: gates[i],
  }));
  return json({ types });
};

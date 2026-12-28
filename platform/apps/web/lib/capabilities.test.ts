import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadContent, type ContentCatalog } from '@digintel/core';

vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));

import { applyReleases, type OverlayRelease } from './capabilities';
import { inGray } from './marketplace';

const CAPABILITIES_DIR = fileURLToPath(new URL('../../../capabilities', import.meta.url));

const rel = (over: Partial<OverlayRelease> & { capabilityId: string; kind: string }): OverlayRelease => ({
  version: '9.9.9',
  status: 'active',
  grayPercent: 0,
  snapshot: { name: '快照名', description: '快照描述', body: 'SNAPSHOT BODY' },
  ...over,
});

describe('applyReleases', () => {
  let catalog: ContentCatalog;
  let skillId: string;
  let agentId: string;
  beforeAll(async () => {
    catalog = (await loadContent(CAPABILITIES_DIR)).catalog;
    skillId = [...catalog.skills.keys()][0];
    agentId = [...catalog.agents.keys()][0];
  });

  it('无发布记录 → 与目录一致', () => {
    const eff = applyReleases(catalog, []);
    expect(eff.skills.get(skillId)).toBe(catalog.skills.get(skillId));
    expect(eff.agents.get(agentId)).toBe(catalog.agents.get(agentId));
  });

  it('active 快照覆盖所有项目，且不修改原目录', () => {
    const original = catalog.skills.get(skillId)!;
    const eff = applyReleases(catalog, [rel({ kind: 'skill', capabilityId: skillId })], 'p1');
    const s = eff.skills.get(skillId)!;
    expect(s.body).toBe('SNAPSHOT BODY');
    expect(s.name).toBe('快照名');
    expect(s.version).toBe('9.9.9');
    expect(s.id).toBe(skillId);
    expect(original.body).not.toBe('SNAPSHOT BODY');
    expect(eff.skills.size).toBe(catalog.skills.size);
  });

  it('gray 仅对命中灰度桶的项目生效，并优先于 active；无 projectId 时忽略 gray', () => {
    const ids = Array.from({ length: 500 }, (_, i) => `p${i}`);
    const inBucket = ids.find((p) => inGray(skillId, p, 10))!;
    const outBucket = ids.find((p) => !inGray(skillId, p, 10))!;
    const releases = [
      rel({ kind: 'skill', capabilityId: skillId, version: '1.0.0', snapshot: { body: 'ACTIVE BODY' } }),
      rel({ kind: 'skill', capabilityId: skillId, version: '2.0.0', status: 'gray', grayPercent: 10, snapshot: { body: 'GRAY BODY' } }),
    ];
    expect(applyReleases(catalog, releases, outBucket).skills.get(skillId)!.body).toBe('ACTIVE BODY');
    const hit = applyReleases(catalog, releases, inBucket).skills.get(skillId)!;
    expect(hit.body).toBe('GRAY BODY');
    expect(hit.version).toBe('2.0.0');
    expect(applyReleases(catalog, releases).skills.get(skillId)!.body).toBe('ACTIVE BODY');
  });

  it('目录中不存在的能力或快照缺 body → 忽略', () => {
    const eff = applyReleases(catalog, [rel({ kind: 'skill', capabilityId: 'not-exist' }), rel({ kind: 'skill', capabilityId: skillId, snapshot: { name: 'x' } })]);
    expect(eff.skills.has('not-exist')).toBe(false);
    expect(eff.skills.get(skillId)).toBe(catalog.skills.get(skillId));
  });

  it('agent 快照同样叠加到 agents', () => {
    const eff = applyReleases(catalog, [rel({ kind: 'agent', capabilityId: agentId })]);
    expect(eff.agents.get(agentId)!.body).toBe('SNAPSHOT BODY');
    expect(eff.skills.get(skillId)).toBe(catalog.skills.get(skillId));
  });
});

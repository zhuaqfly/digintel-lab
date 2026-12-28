// 有效能力目录：目录内容 + 能力市场发布快照（active 全量覆盖；gray 仅对落入灰度桶的项目覆盖，优先于 active）
import type { ContentCatalog } from '@digintel/core';
import { prisma } from '@digintel/db';
import { getRegistry } from '@/lib/registry';
import { inGray } from './marketplace';

/** 发布快照：发布时的目录正文 */
export interface ReleaseSnapshot {
  name?: string;
  description?: string;
  body: string;
}

export interface OverlayRelease {
  kind: string;
  capabilityId: string;
  version: string;
  status: string;
  grayPercent: number;
  snapshot: unknown;
}

function snapshotOf(raw: unknown): ReleaseSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (typeof s.body !== 'string' || !s.body.trim()) return null;
  return { name: typeof s.name === 'string' ? s.name : undefined, description: typeof s.description === 'string' ? s.description : undefined, body: s.body };
}

/**
 * 纯函数：把发布快照叠加到目录副本上（不修改原目录）。
 * 顺序：目录 → active（所有项目）→ gray（仅 projectId 落入灰度桶时；projectId 为空表示全局视角，忽略灰度）
 */
export function applyReleases(catalog: ContentCatalog, releases: OverlayRelease[], projectId?: string): ContentCatalog {
  const skills = new Map(catalog.skills);
  const agents = new Map(catalog.agents);
  const apply = (r: OverlayRelease, order: 'active' | 'gray') => {
    if (r.status !== order) return;
    if (order === 'gray' && (!projectId || !inGray(r.capabilityId, projectId, r.grayPercent))) return;
    const snap = snapshotOf(r.snapshot);
    if (!snap) return;
    if (r.kind === 'skill') {
      const base = skills.get(r.capabilityId);
      if (base) skills.set(r.capabilityId, { ...base, name: snap.name ?? base.name, description: snap.description ?? base.description, body: snap.body, version: r.version });
    } else if (r.kind === 'agent') {
      const base = agents.get(r.capabilityId);
      if (base) agents.set(r.capabilityId, { ...base, name: snap.name ?? base.name, description: snap.description ?? base.description, body: snap.body, version: r.version });
    }
  };
  for (const r of releases) apply(r, 'active');
  for (const r of releases) apply(r, 'gray');
  return { skills, agents, legacy: catalog.legacy };
}

/** 有效目录：projectId 为空 → 目录 + active 快照；给定项目 → 再叠加其命中的 gray 快照 */
export async function getEffectiveCatalog(projectId?: string): Promise<ContentCatalog> {
  const { catalog } = await getRegistry();
  const releases = await prisma.capabilityRelease.findMany({
    where: { status: { in: ['active', 'gray'] } },
    select: { kind: true, capabilityId: true, version: true, status: true, grayPercent: true, snapshot: true },
    orderBy: { activatedAt: 'asc' },
  });
  return applyReleases(catalog, releases, projectId);
}

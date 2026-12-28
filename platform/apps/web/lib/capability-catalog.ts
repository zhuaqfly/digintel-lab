// 能力目录：Skill / Agent 的阶段 × 专业域归属、评测覆盖、被引用关系与在用发布状态（能力目录页；scanCapabilityRefs 供发布管理复用）
import {
  lifecycleKey,
  resolveActivities,
  resolveHint,
  resolveProcessAgent,
  type ContentCatalog,
  type Registry,
  type SkillIo,
} from "@digintel/core";
import { prisma } from "@digintel/db";
import { loadEvalCaseCounts } from "@/lib/eval-cases";
import { compareDomains } from "@/lib/journey";
import type { ReleaseRow } from "@/lib/marketplace";
import { getRegistry } from "@/lib/registry";

export interface EvalBrief {
  id: string;
  passed: number;
  failed: number;
  avgScore: number;
  skillVersion: string | null;
  createdAt: Date;
}

export interface ActivityRef {
  projectTypeId: string;
  projectTypeName: string;
  stageKey: string;
  activityKey: string;
  activityName: string;
  /** 活动执行 Agent（process_agent 经 process_agents 解析后的 Agent id；未解析为空串） */
  agentId: string;
}

export interface CatalogRow {
  kind: "skill" | "agent";
  id: string;
  name: string;
  description: string;
  version: string;
  /** 专业域 id；跨域通用 Skill / 通用过程 Agent 为 null */
  domain: string | null;
  /** 元阶段 key；Skill 空数组表示全阶段，Agent 为其作为过程 Agent 参与的活动所在阶段 */
  stages: string[];
  /** Skill：平台内部工具（internal: true），不参与项目交付与评测覆盖；Agent 恒为 false */
  internal: boolean;
  evalCases: number;
  latestEval: EvalBrief | null;
  /** 在用发布状态（发布管理快照）；null = 无在用记录，线上直接使用目录内容 */
  release: ReleaseState | null;
  /** 通过主题域 skill_ids / agent_ids 或活动引用该能力的项目类型（model = 服务形态 key，与「我的项目」横轴一致） */
  projectTypes: { id: string; name: string; model: string }[];
  activities: ActivityRef[];
  /** Skill：available_skills 中声明可用的 Agent */
  agents: { id: string; name: string }[];
}

export interface CapabilityCatalogView {
  stages: { key: string; name: string }[];
  /** 专业域，按 sort_order 排序（与「我的项目」主题行一致） */
  domains: { id: string; name: string; sortOrder?: number }[];
  skills: CatalogRow[];
  agents: CatalogRow[];
}

interface RefAcc {
  projectTypes: Map<string, { id: string; name: string; model: string }>;
  activities: Map<string, ActivityRef>;
  agents: Map<string, { id: string; name: string }>;
}

/** 扫描项目类型：主题域 skill_ids / agent_ids + 生命周期各阶段活动（skill_hints 经 legacy 别名解析、process_agent 经 process_agents 解析） */
export function scanCapabilityRefs(
  registry: Registry,
  catalog: ContentCatalog,
): Map<string, RefAcc> {
  const acc = new Map<string, RefAcc>();
  const get = (key: string) => {
    let a = acc.get(key);
    if (!a)
      acc.set(
        key,
        (a = {
          projectTypes: new Map(),
          activities: new Map(),
          agents: new Map(),
        }),
      );
    return a;
  };
  for (const type of registry.projectTypes.values()) {
    const domainIds = [type.domain_id, ...type.secondary_domain_ids];
    for (const domainId of domainIds) {
      const domain = domainId ? registry.domains.get(domainId) : undefined;
      if (!domain) continue;
      const typeRef = {
        id: type.id,
        name: type.name,
        model: type.engagement_model,
      };
      for (const s of domain.skill_ids)
        get(`skill:${s}`).projectTypes.set(type.id, typeRef);
      for (const a of domain.agent_ids)
        get(`agent:${a}`).projectTypes.set(type.id, typeRef);
    }
    const lifecycle = registry.lifecycles.get(
      lifecycleKey(type.lifecycle_template_id),
    );
    for (const ts of lifecycle?.stages ?? []) {
      for (const act of resolveActivities(registry, type, ts.stage_key)) {
        const agent = resolveProcessAgent(catalog, act.process_agent);
        const ref: ActivityRef = {
          projectTypeId: type.id,
          projectTypeName: type.name,
          stageKey: ts.stage_key,
          activityKey: act.key,
          activityName: act.name,
          agentId: agent?.id ?? "",
        };
        if (agent)
          get(`agent:${agent.id}`).activities.set(
            `${type.id}:${ts.stage_key}:${act.key}`,
            ref,
          );
        for (const hint of act.skill_hints) {
          const skillId = resolveHint(catalog, hint);
          if (skillId)
            get(`skill:${skillId}`).activities.set(
              `${type.id}:${ts.stage_key}:${act.key}`,
              ref,
            );
        }
      }
    }
  }
  for (const agent of catalog.agents.values()) {
    for (const s of agent.availableSkills) {
      const skillId = resolveHint(catalog, s);
      if (skillId)
        get(`skill:${skillId}`).agents.set(agent.id, {
          id: agent.id,
          name: agent.name,
        });
    }
  }
  return acc;
}

/** 最近一次评测（按 Skill） */
export async function loadLatestEvals(): Promise<Map<string, EvalBrief>> {
  const evals = await prisma.evalRun.findMany({
    orderBy: { createdAt: "desc" },
    take: 2000,
    select: {
      id: true,
      skillId: true,
      passed: true,
      failed: true,
      avgScore: true,
      skillVersion: true,
      createdAt: true,
    },
  });
  const latest = new Map<string, EvalBrief>();
  for (const e of evals) {
    if (!latest.has(e.skillId))
      latest.set(e.skillId, {
        id: e.id,
        passed: e.passed,
        failed: e.failed,
        avgScore: e.avgScore,
        skillVersion: e.skillVersion,
        createdAt: e.createdAt,
      });
  }
  return latest;
}

export interface ReleaseState {
  /** 全量版本：对所有项目生效 */
  active: { version: string } | null;
  /** 灰度版本：仅对落入灰度桶的项目生效（优先于 active） */
  gray: { version: string; grayPercent: number } | null;
  /** 已创建但未进入灰度 / 全量的草稿 */
  draft: { version: string } | null;
}

type ReleaseRecord = Pick<ReleaseRow, "kind" | "capabilityId" | "version" | "status" | "grayPercent">;

/** 发布记录 → 每个能力的在用状态（kind:id）；已回滚 / 已停用不计入，无在用记录的能力不出现 */
export function releaseStatesOf(releases: ReleaseRecord[]): Map<string, ReleaseState> {
  const map = new Map<string, ReleaseState>();
  for (const r of releases) {
    const key = `${r.kind}:${r.capabilityId}`;
    const s = map.get(key);
    if (r.status === "active" && !s?.active) map.set(key, { active: { version: r.version }, gray: s?.gray ?? null, draft: s?.draft ?? null });
    else if (r.status === "gray" && !s?.gray) map.set(key, { active: s?.active ?? null, gray: { version: r.version, grayPercent: r.grayPercent }, draft: s?.draft ?? null });
    else if (r.status === "draft" && !s?.draft) map.set(key, { active: s?.active ?? null, gray: s?.gray ?? null, draft: { version: r.version } });
  }
  return map;
}

export async function loadReleaseStates(): Promise<Map<string, ReleaseState>> {
  const releases = await prisma.capabilityRelease.findMany({
    where: { status: { in: ["draft", "gray", "active"] } },
    select: { kind: true, capabilityId: true, version: true, status: true, grayPercent: true },
  });
  return releaseStatesOf(releases);
}

/** 全量能力目录（阶段 × 专业域 × 引用关系 × 评测覆盖 × 在用发布状态） */
export async function buildCapabilityCatalog(): Promise<CapabilityCatalogView> {
  const { registry, catalog } = await getRegistry();
  const [caseCounts, latestEvals, refs, releases] = await Promise.all([
    loadEvalCaseCounts(),
    loadLatestEvals(),
    Promise.resolve(scanCapabilityRefs(registry, catalog)),
    loadReleaseStates(),
  ]);
  const row = (
    kind: "skill" | "agent",
    id: string,
    meta: {
      name: string;
      description: string;
      version: string;
      internal?: boolean;
    },
    domain: string | null,
    stages: string[],
  ): CatalogRow => {
    const r = refs.get(`${kind}:${id}`);
    return {
      kind,
      id,
      name: meta.name,
      description: meta.description,
      version: meta.version,
      domain,
      stages,
      internal: kind === "skill" && meta.internal === true,
      evalCases: kind === "skill" ? (caseCounts.get(id) ?? 0) : 0,
      latestEval: kind === "skill" ? (latestEvals.get(id) ?? null) : null,
      release: releases.get(`${kind}:${id}`) ?? null,
      projectTypes: [...(r?.projectTypes.values() ?? [])],
      activities: [...(r?.activities.values() ?? [])],
      agents: [...(r?.agents.values() ?? [])],
    };
  };
  const agentStageMap = new Map<string, Set<string>>();
  for (const [key, r] of refs) {
    if (!key.startsWith("agent:")) continue;
    const set = agentStageMap.get(key.slice(6)) ?? new Set<string>();
    for (const a of r.activities.values()) set.add(a.stageKey);
    agentStageMap.set(key.slice(6), set);
  }
  const skills = [...catalog.skills.values()].map((s) =>
    row("skill", s.id, s, s.domain, s.stages),
  );
  const agents = [...catalog.agents.values()].map((a) =>
    row("agent", a.id, a, a.domainId, [...(agentStageMap.get(a.id) ?? [])]),
  );
  return {
    stages: [...registry.stageDefinitions.values()].map((s) => ({
      key: s.key,
      name: s.name,
    })),
    domains: [...registry.domains.values()]
      .map((d) => ({ id: d.id, name: d.name, sortOrder: d.sort_order }))
      .sort(compareDomains),
    skills,
    agents,
  };
}

export interface CapabilityDetail {
  kind: "skill" | "agent";
  id: string;
  inputs: SkillIo[];
  outputs: SkillIo[];
  /** SKILL.md / AGENT.md 正文（Markdown） */
  body: string;
}

/** 能力详情：正文与输入输出；列表接口不带正文，由详情抽屉按需加载 */
export async function loadCapabilityDetail(
  kind: "skill" | "agent",
  id: string,
): Promise<CapabilityDetail | null> {
  const { catalog } = await getRegistry();
  if (kind === "skill") {
    const s = catalog.skills.get(id);
    return s
      ? { kind, id, inputs: s.inputs, outputs: s.outputs, body: s.body }
      : null;
  }
  const a = catalog.agents.get(id);
  return a ? { kind, id, inputs: [], outputs: [], body: a.body } : null;
}

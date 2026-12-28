// 内容目录统一入口：加载注册表 + Skill/Agent 目录并做一致性检查
import path from 'node:path';
import { ConfigLoadError, loadRegistry } from '../config-loader/loader.js';
import type { ConfigIssue, Registry } from '../config-loader/types.js';
import { loadAgents, type AgentMeta } from './agents.js';
import { checkRegistry, formatIssues, type ContentCatalog } from './check.js';
import { loadLegacyMap } from './legacy-map.js';
import { loadSkills, resolveSkillHint } from './skills.js';

export class ContentError extends Error {
  constructor(public readonly issues: ConfigIssue[]) {
    super(`内容目录检查失败（${issues.length} 个问题）：\n${formatIssues(issues)}`);
    this.name = 'ContentError';
  }
}

export interface LoadedContent {
  registry: Registry;
  catalog: ContentCatalog;
  /** 内容目录一致性检查的问题（未抛错时为空） */
  issues: ConfigIssue[];
  warnings: string[];
}

export interface LoadContentOptions {
  /** 是否在有问题时抛出 ContentError（默认 true，fail-fast） */
  strict?: boolean;
}

/**
 * 加载 capabilities 目录：project-types/（注册表）+ skills/ + agents/ + legacy-map.yaml，
 * 并执行 checkRegistry。默认严格模式：注册表或内容目录有问题即抛错。
 */
export async function loadContent(capabilitiesDir: string, options: LoadContentOptions = {}): Promise<LoadedContent> {
  const { strict = true } = options;
  const registry = await loadRegistry(path.join(capabilitiesDir, 'project-types'));
  const legacy = loadLegacyMap(capabilitiesDir);
  const { skills, warnings } = loadSkills(capabilitiesDir, legacy);
  const agents = loadAgents(capabilitiesDir);
  const catalog: ContentCatalog = { skills, agents, legacy };
  const issues = checkRegistry(registry, catalog);
  if (strict && issues.length) throw new ContentError(issues);
  return { registry, catalog, issues, warnings };
}

/** 解析活动 skill_hints → Skill 目录 id（先按 Skill id，再按 legacy-map 别名） */
export function resolveHint(catalog: ContentCatalog, hint: string): string | undefined {
  return resolveSkillHint(catalog.legacy, hint, catalog.skills);
}

/** 元阶段活动的 process_agent 逻辑名 → 真实 Agent 目录 id */
export function resolveProcessAgent(catalog: ContentCatalog, processAgent: string): AgentMeta | undefined {
  const id = catalog.legacy.processAgents[processAgent] ?? processAgent;
  return catalog.agents.get(id);
}

/** 专业域 → 归属的域 Agent 列表（按 registry 中声明顺序） */
export function resolveDomainAgents(registry: Registry, catalog: ContentCatalog, domainIds: (string | undefined)[]): AgentMeta[] {
  const out: AgentMeta[] = [];
  for (const domainId of domainIds) {
    const domain = domainId ? registry.domains.get(domainId) : undefined;
    for (const id of domain?.agent_ids ?? []) {
      const agent = catalog.agents.get(id);
      if (agent) out.push(agent);
    }
  }
  return out;
}

export { ConfigLoadError, checkRegistry, formatIssues };
export type { ContentCatalog, ConfigIssue, Registry };
export type { AgentMeta } from './agents.js';
export type { LegacyMap } from './legacy-map.js';
export type { SkillIo, SkillMeta } from './skills.js';

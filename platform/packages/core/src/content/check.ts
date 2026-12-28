// 注册表 ↔ 内容目录 一致性检查：域声明的 skill_ids / agent_ids 必须在目录中真实存在
import { lifecycleKey, resolveActivities } from '../config-loader/loader.js';
import type { Registry } from '../config-loader/types.js';
import type { ConfigIssue } from '../config-loader/types.js';
import type { AgentMeta } from './agents.js';
import type { LegacyMap } from './legacy-map.js';
import type { SkillMeta } from './skills.js';
import { resolveSkillHint } from './skills.js';

export interface ContentCatalog {
  skills: Map<string, SkillMeta>;
  agents: Map<string, AgentMeta>;
  legacy: LegacyMap;
}

/** 被项目引用的 Skill：主题域 skill_ids + 各项目类型各阶段活动的 skill_hints（别名按 legacy-map 解析） */
function referencedSkills(registry: Registry, catalog: ContentCatalog): Set<string> {
  const referenced = new Set<string>();
  for (const domain of registry.domains.values()) for (const id of domain.skill_ids) referenced.add(id);
  const aliasSlug = (hint: string) => {
    if (catalog.skills.has(hint)) return hint;
    const alias = catalog.legacy.skillAliases[hint];
    return alias ? alias.split('/').pop() : undefined;
  };
  for (const type of registry.projectTypes.values()) {
    const lifecycle = registry.lifecycles.get(lifecycleKey(type.lifecycle_template_id));
    for (const ts of lifecycle?.stages ?? []) {
      for (const act of resolveActivities(registry, type, ts.stage_key)) {
        for (const hint of act.skill_hints) {
          const id = aliasSlug(hint);
          if (id) referenced.add(id);
        }
      }
    }
  }
  return referenced;
}

/**
 * 返回全部问题（空数组 = 通过）。不抛错，便于 CLI 聚合输出。
 * 检查项：
 * - SKILL_NOT_FOUND：域 skill_ids、legacy-map skill_aliases 指向不存在的 Skill
 * - AGENT_NOT_FOUND：域 agent_ids、legacy-map process_agents 指向不存在的 Agent
 * - AGENT_UNREGISTERED：agents/<id>/ 存在但 registry.yaml 未登记
 * - SKILL_UNREFERENCED：交付类 Skill 未被任何项目引用（孤儿）；平台工具应标记 internal: true
 * - INTERNAL_SKILL_REFERENCED：internal Skill 出现在 skill_ids / skill_hints 中
 * - SKILL_NOT_MOUNTED：非内部 Skill 未挂载到任何 Agent，或活动绑定的 Skill 未挂载到其执行 Agent（available_skills）
 */
export function checkRegistry(registry: Registry, catalog: ContentCatalog): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const { skills, agents, legacy } = catalog;
  const push = (code: ConfigIssue['code'], file: string, path: string, message: string) => issues.push({ code, file, path, message });

  for (const domain of registry.domains.values()) {
    const file = `domains/${domain.id}.yaml`;
    domain.skill_ids.forEach((id, i) => {
      if (!skills.has(id)) push('SKILL_NOT_FOUND', file, `skill_ids[${i}]`, `专业域 ${domain.id} 引用的 Skill「${id}」在 skills/ 目录中不存在`);
    });
    domain.agent_ids.forEach((id, i) => {
      if (!agents.has(id)) push('AGENT_NOT_FOUND', file, `agent_ids[${i}]`, `专业域 ${domain.id} 引用的 Agent「${id}」在 agents/ 目录中不存在`);
    });
  }

  for (const [hint, alias] of Object.entries(legacy.skillAliases)) {
    const slug = alias.split('/').pop() ?? '';
    if (!skills.has(slug)) push('SKILL_NOT_FOUND', 'legacy-map.yaml', `skill_aliases.${hint}`, `别名「${hint}」指向的 Skill「${alias}」不存在`);
  }
  for (const [logical, id] of Object.entries(legacy.processAgents)) {
    if (!agents.has(id)) push('AGENT_NOT_FOUND', 'legacy-map.yaml', `process_agents.${logical}`, `通用过程 Agent「${logical}」指向的 Agent「${id}」不存在`);
  }

  for (const agent of agents.values()) {
    if (!agent.registered) {
      push('AGENT_UNREGISTERED', 'agents/registry.yaml', `agents.${agent.id}`, `Agent 目录「${agent.id}」未在 agents/registry.yaml 中登记`);
    } else if (agent.kind === 'domain' && agent.domainId && !registry.domains.has(agent.domainId)) {
      push('AGENT_NOT_FOUND', 'agents/registry.yaml', `agents.${agent.id}.domain_id`, `Agent「${agent.id}」归属的专业域「${agent.domainId}」未定义`);
    }
  }

  const referenced = referencedSkills(registry, catalog);
  for (const skill of skills.values()) {
    const file = `skills/${skill.rel}/SKILL.md`;
    if (skill.internal) {
      if (referenced.has(skill.id)) push('INTERNAL_SKILL_REFERENCED', file, 'internal', `平台工具 Skill「${skill.id}」被项目引用（skill_ids / skill_hints）；内部 Skill 不参与项目交付，请移除引用或取消 internal 标记`);
    } else if (!referenced.has(skill.id)) {
      push('SKILL_UNREFERENCED', file, 'internal', `Skill「${skill.id}」未被任何项目类型的主题域或活动引用（skill_ids / skill_hints）；如为平台工具请标记 internal: true`);
    }
  }

  // Skill ↔ Agent 挂载一致性：非内部 Skill 至少被一个 Agent 执行；活动 skill_hints 解析出的 Skill 必须挂载在其执行 Agent 的 available_skills 中（否则运行时静默不注入）
  const agentHasSkill = (agent: AgentMeta, skillId: string) => agent.availableSkills.some((ref) => resolveSkillHint(legacy, ref, skills) === skillId);
  for (const skill of skills.values()) {
    if (skill.internal) continue;
    if (![...agents.values()].some((a) => agentHasSkill(a, skill.id))) push('SKILL_NOT_MOUNTED', `skills/${skill.rel}/SKILL.md`, 'id', `Skill「${skill.id}」未挂载到任何 Agent（AGENT.md available_skills），项目活动中无法被编排执行`);
  }
  for (const type of registry.projectTypes.values()) {
    const lifecycle = registry.lifecycles.get(lifecycleKey(type.lifecycle_template_id));
    for (const ts of lifecycle?.stages ?? []) {
      for (const act of resolveActivities(registry, type, ts.stage_key)) {
        const agent = agents.get(legacy.processAgents[act.process_agent] ?? act.process_agent);
        if (!agent) continue;
        for (const hint of act.skill_hints) {
          const id = resolveSkillHint(legacy, hint, skills);
          if (id && !agentHasSkill(agent, id)) push('SKILL_NOT_MOUNTED', `project-types/${type.id}.yaml`, `stages.${ts.stage_key}.activities.${act.key}.skill_hints`, `活动「${act.name}」由 Agent「${agent.id}」执行，但该 Agent 未挂载其绑定的 Skill「${id}」；请在 AGENT.md available_skills 中声明，或把活动的 process_agent 改为对应专业域 Agent`);
        }
      }
    }
  }

  return issues;
}

export function formatIssues(issues: ConfigIssue[]): string {
  return issues.map((i) => `[${i.code}] ${i.file}#${i.path}: ${i.message}`).join('\n');
}

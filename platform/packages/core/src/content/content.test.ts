import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { checkRegistry, loadContent, resolveDomainAgents, resolveHint, resolveProcessAgent } from './index.js';
import type { Registry } from '../config-loader/types.js';

// platform/packages/core/src/content/ → platform/capabilities/
export const CAPABILITIES_DIR = fileURLToPath(new URL('../../../../capabilities/', import.meta.url));

describe('loadContent', () => {
  it('真实能力目录：注册表与内容目录零问题', async () => {
    const { registry, catalog, issues, warnings } = await loadContent(CAPABILITIES_DIR);
    expect(issues).toEqual([]);
    expect(warnings).toEqual([]);
    expect(catalog.skills.size).toBe(32);
    expect(catalog.agents.size).toBe(8);
    expect(registry.projectTypes.size).toBe(13);
  });

  it('Skill 元数据：id = 目录 slug，domain / stages 由 frontmatter 或 legacy-map 推导', async () => {
    const { catalog } = await loadContent(CAPABILITIES_DIR);
    const maturity = catalog.skills.get('maturity-assessment')!;
    expect(maturity.name).toBe('成熟度评估');
    // 交付类 Skill：frontmatter 必须有中文名与描述（能力目录页统一展示）；平台工具 name 与目录 id 一致
    for (const s of catalog.skills.values()) {
      if (s.internal) continue;
      expect(s.name, s.id).not.toBe(s.id);
      expect(s.description, s.id).not.toBe('');
    }
    expect(maturity.domain).toBe('transformation-strategy');
    expect(maturity.stages).toEqual(['investigate']);
    expect(maturity.body).toMatch(/成熟度评估/);

    expect(catalog.skills.get('data-governance')!.domain).toBe('data-governance');
    expect(catalog.skills.get('data-asset-audit')!.domain).toBe('data-governance');
    expect(catalog.skills.get('ppt-generation')!.domain).toBeNull();
    expect(catalog.skills.get('ppt-generation')!.group).toBe('_shared');
    // 平台工具：internal 标记来自 frontmatter，name 与目录 id 一致
    expect(catalog.skills.get('skill-creator')).toMatchObject({ internal: true, name: 'skill-creator' });
    expect(catalog.skills.get('skill-reviewer')).toMatchObject({ internal: true, name: 'skill-reviewer' });
    expect(catalog.skills.get('ppt-generation')!.internal).toBe(false);
    expect(catalog.skills.has('project-onboarding')).toBe(false);
    expect(catalog.skills.get('poc-design')!.stages).toEqual(['design', 'validate']);
  });

  it('Agent 元数据：kind / domainId 来自 agents/registry.yaml', async () => {
    const { catalog } = await loadContent(CAPABILITIES_DIR);
    expect(catalog.agents.get('diagnosis-agent')).toMatchObject({ kind: 'domain', domainId: 'transformation-strategy', registered: true });
    expect(catalog.agents.get('consulting-workflow')).toMatchObject({ kind: 'process', domainId: null });
    expect(catalog.agents.get('data-governance-agent')!.availableSkills).toContain('data-asset-audit');
  });

  it('resolveHint / resolveProcessAgent / resolveDomainAgents', async () => {
    const { registry, catalog } = await loadContent(CAPABILITIES_DIR);
    expect(resolveHint(catalog, 'maturity-assessment')).toBe('maturity-assessment');
    expect(resolveHint(catalog, 'interview-outline')).toBe('executive-interview');
    expect(resolveHint(catalog, 'no-such-hint')).toBeUndefined();
    expect(resolveProcessAgent(catalog, 'design-agent')?.id).toBe('consulting-workflow');
    expect(resolveProcessAgent(catalog, 'deliver-agent')?.id).toBe('delivery-agent');
    const pt = registry.projectTypes.get('data-governance-planning')!;
    expect(resolveDomainAgents(registry, catalog, [pt.domain_id, ...(pt.secondary_domain_ids ?? [])]).map((a) => a.id)).toEqual([
      'data-governance-agent',
      'diagnosis-agent',
      'top-level-design-agent',
    ]);
  });
});

describe('checkRegistry', () => {
  it('域引用不存在的 Skill / Agent、Agent 未登记时报告对应问题码', async () => {
    const { registry, catalog } = await loadContent(CAPABILITIES_DIR);
    const fake: Registry = {
      ...registry,
      domains: new Map([
        [
          'x',
          {
            ...registry.domains.get('data-governance')!,
            id: 'x',
            skill_ids: ['data-asset-audit', 'ghost-skill'],
            agent_ids: ['ghost-agent'],
          },
        ],
      ]),
    };
    const issues = checkRegistry(fake, catalog);
    const codes = issues.map((i) => `${i.code}@${i.path}`);
    expect(codes).toContain('SKILL_NOT_FOUND@skill_ids[1]');
    expect(codes).toContain('AGENT_NOT_FOUND@agent_ids[0]');
  });

  it('legacy-map 别名 / 过程 Agent 指向不存在的目录时报告问题', async () => {
    const { registry, catalog } = await loadContent(CAPABILITIES_DIR);
    const issues = checkRegistry(registry, {
      ...catalog,
      legacy: {
        ...catalog.legacy,
        skillAliases: { ...catalog.legacy.skillAliases, foo: '_shared/ghost' },
        processAgents: { ...catalog.legacy.processAgents, 'ghost-agent': 'ghost-dir' },
      },
    });
    expect(issues.map((i) => i.code)).toEqual(['SKILL_NOT_FOUND', 'AGENT_NOT_FOUND']);
  });

  it('internal Skill 被项目引用 → INTERNAL_SKILL_REFERENCED；交付 Skill 未被引用 / 未挂载 → SKILL_UNREFERENCED + SKILL_NOT_MOUNTED', async () => {
    const { registry, catalog } = await loadContent(CAPABILITIES_DIR);
    const skills = new Map(catalog.skills);
    skills.set('ppt-generation', { ...skills.get('ppt-generation')!, internal: true });
    skills.set('skill-creator', { ...skills.get('skill-creator')!, internal: false });
    const issues = checkRegistry(registry, { ...catalog, skills });
    expect(issues.map((i) => `${i.code}@${i.path}`).sort()).toEqual(['INTERNAL_SKILL_REFERENCED@internal', 'SKILL_NOT_MOUNTED@id', 'SKILL_UNREFERENCED@internal']);
    expect(issues.find((i) => i.code === 'INTERNAL_SKILL_REFERENCED')!.message).toContain('ppt-generation');
    expect(issues.find((i) => i.code === 'SKILL_UNREFERENCED')!.message).toContain('skill-creator');
    expect(issues.find((i) => i.code === 'SKILL_NOT_MOUNTED')!.message).toContain('skill-creator');
  });

  it('活动绑定的 Skill 未挂载到其执行 Agent → SKILL_NOT_MOUNTED（定位到活动）；真实内容目录无此类问题', async () => {
    const { registry, catalog, issues } = await loadContent(CAPABILITIES_DIR);
    expect(issues.filter((i) => i.code === 'SKILL_NOT_MOUNTED')).toEqual([]);
    const agents = new Map(catalog.agents);
    agents.set('diagnosis-agent', { ...agents.get('diagnosis-agent')!, availableSkills: agents.get('diagnosis-agent')!.availableSkills.filter((s) => s !== 'maturity-assessment') });
    const broken = checkRegistry(registry, { ...catalog, agents });
    const hit = broken.find((i) => i.code === 'SKILL_NOT_MOUNTED' && i.path.endsWith('.skill_hints') && i.message.includes('maturity-assessment'))!;
    expect(hit.path).toMatch(/^stages\.[a-z]+\.activities\.[a-z-]+\.skill_hints$/);
    expect(hit.message).toContain('diagnosis-agent');
    // 该 Skill 仅挂载在 diagnosis-agent 上，移除后同时触发「未挂载到任何 Agent」
    expect(broken.some((i) => i.code === 'SKILL_NOT_MOUNTED' && i.path === 'id' && i.message.includes('maturity-assessment'))).toBe(true);
  });
});

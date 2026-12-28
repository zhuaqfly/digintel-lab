// 注册表加载：真实能力目录（platform/capabilities）零问题，3 个内置类型可用
import { describe, expect, it, beforeAll } from 'vitest';
import { fileURLToPath } from 'node:url';

process.env.DIGINTEL_CAPABILITIES_DIR = fileURLToPath(new URL('../../../capabilities/', import.meta.url));

import { domainName, getLifecycle, getProjectType, getRegistry, capabilitiesDir } from '@/lib/registry';

const BUILTIN_TYPES = ['transformation-top-level-planning', 'data-governance-planning', 'dcmm-maturity-assessment', 'ai-scenario-planning', 'business-process-restructuring', 'it-planning-ea', 'org-change-training'];

describe('registry', () => {
  let registry: Awaited<ReturnType<typeof getRegistry>>['registry'];

  beforeAll(async () => {
    const loaded = await getRegistry();
    registry = loaded.registry;
  });

  it('能力目录指向 platform/capabilities', () => {
    expect(capabilitiesDir().replace(/\\/g, '/')).toMatch(/platform\/capabilities\/?$/);
  });

  it('内置 7 个项目类型全部加载且为 active', () => {
    for (const id of BUILTIN_TYPES) {
      const t = registry.projectTypes.get(id);
      expect(t, id).toBeDefined();
      expect(t!.status).toBe('active');
      expect(t!.lifecycle_template_id.id).toBeTruthy();
    }
    expect(registry.projectTypes.size).toBeGreaterThanOrEqual(BUILTIN_TYPES.length);
  });

  it('每个类型的生命周期模板与主域均存在', () => {
    for (const t of registry.projectTypes.values()) {
      expect(() => getLifecycle(registry, t), t.id).not.toThrow();
      expect(registry.domains.has(t.domain_id), t.id).toBe(true);
    }
  });

  it('getProjectType 对未知类型抛错', () => {
    expect(() => getProjectType(registry, 'not-a-type')).toThrow(/未知项目类型/);
  });

  it('domainName 返回中文名称，缺省返回空串', () => {
    expect(domainName(registry, 'data-governance')).not.toBe('data-governance');
    expect(domainName(registry, undefined)).toBe('');
    expect(domainName(registry, 'unknown-domain')).toBe('unknown-domain');
  });
});

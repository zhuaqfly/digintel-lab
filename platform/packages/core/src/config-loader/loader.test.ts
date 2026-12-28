// 配置加载器测试：以仓库内的真实配置集为基线，复制到临时目录后注入单一错误，断言对应问题码
import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { ConfigLoadError, loadRegistry, resolveActivities } from './loader.js';
import type { ConfigIssue, IssueCode } from './types.js';

// platform/packages/core/src/config-loader/ → platform/capabilities/project-types/
export const REAL_ROOT = fileURLToPath(new URL('../../../../capabilities/project-types/', import.meta.url));
const PROJECT_TYPE_FILE = 'data-governance-planning.yaml';
const LIFECYCLE_FILE = 'lifecycles/planning-lifecycle.yaml';
const STAGES_FILE = 'stages/stage-definitions.yaml';

type Doc = Record<string, any>;

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** 复制真实配置集到临时目录，并可注入修改 */
function fixture(mutate?: (dir: string) => void): string {
  const dir = path.join(tmpdir(), `digintel-config-${randomUUID()}`);
  cpSync(REAL_ROOT, dir, { recursive: true });
  mutate?.(dir);
  created.push(dir);
  return dir;
}

function editYaml(file: string, mutate: (doc: Doc) => void): void {
  const doc = YAML.parse(readFileSync(file, 'utf8')) as Doc;
  mutate(doc);
  writeFileSync(file, YAML.stringify(doc));
}

/** 断言加载失败且包含给定问题码，返回全部问题 */
async function expectIssues(rootDir: string, ...codes: IssueCode[]): Promise<ConfigIssue[]> {
  let caught: unknown;
  try {
    await loadRegistry(rootDir);
  } catch (e) {
    caught = e;
  }
  expect(caught, '期望抛出 ConfigLoadError').toBeInstanceOf(ConfigLoadError);
  const issues = (caught as ConfigLoadError).issues;
  for (const code of codes) {
    expect(issues.map((i) => i.code), `期望问题码 ${code}`).toContain(code);
  }
  return issues;
}

describe('loadRegistry', () => {
  it('真实配置集：零问题加载，四类实体全部解析', async () => {
    const registry = await loadRegistry(REAL_ROOT);
    expect([...registry.stageDefinitions.keys()]).toEqual(['mobilize', 'investigate', 'design', 'validate', 'deliver', 'operate']);
    expect([...registry.domains.keys()].sort()).toEqual(['ai-application', 'business-process', 'data-governance', 'it-planning', 'org-change', 'transformation-strategy']);
    expect([...registry.lifecycles.keys()].sort()).toEqual(['assessment-lifecycle@1.0.0', 'implementation-lifecycle@1.0.0', 'planning-lifecycle@1.0.0']);
    expect(registry.projectTypes.size).toBe(13);
    expect([...registry.projectTypes.keys()].sort()).toEqual([
      'ai-maturity-assessment',
      'ai-pilot-implementation',
      'ai-scenario-planning',
      'business-domain-transformation',
      'business-process-restructuring',
      'data-governance-implementation',
      'data-governance-planning',
      'dcmm-maturity-assessment',
      'digital-transformation-maturity-assessment',
      'it-planning-ea',
      'org-change-training',
      'transformation-advisor',
      'transformation-top-level-planning',
    ]);

    const pt = registry.projectTypes.get('data-governance-planning')!;
    expect(pt.engagement_model).toBe('planning');
    expect(pt.activities['dcmm-assessment']?.process_agent).toBe('data-governance-agent');
    expect(registry.lifecycles.get('planning-lifecycle@1.0.0')!.stages.length).toBe(5);
    expect(registry.lifecycles.get('implementation-lifecycle@1.0.0')!.stages.map((s) => s.stage_key)).toEqual(['mobilize', 'investigate', 'design', 'deliver']);
    expect(registry.projectTypes.get('it-planning-ea')!.lifecycle_template_id.id).toBe('planning-lifecycle');
    expect(registry.projectTypes.get('business-process-restructuring')!.lifecycle_template_id.id).toBe('planning-lifecycle');
  });

  it('resolveActivities：stage_overrides 覆盖后按「通用 ∪ 类型专属」解析', async () => {
    const registry = await loadRegistry(REAL_ROOT);
    const pt = registry.projectTypes.get('data-governance-planning')!;

    const investigate = resolveActivities(registry, pt, 'investigate');
    expect(investigate.map((a) => a.key)).toEqual(['stakeholder-interview', 'document-review', 'data-asset-audit', 'dcmm-assessment', 'gap-analysis']);
    expect(investigate[0]?.name).toBe('干系人访谈'); // 通用活动：来自 StageDefinition
    expect(investigate[2]?.name).toBe('数据资产盘点'); // 类型专属活动：来自 ProjectType.activities

    const design = resolveActivities(registry, pt, 'design');
    expect(design.map((a) => a.key)).toEqual(['governance-system-design', 'data-architecture-design', 'data-standard-design', 'roadmap-design']);

    const mobilize = resolveActivities(registry, pt, 'mobilize'); // 未覆盖：沿用模板默认清单
    expect(mobilize.map((a) => a.key)).toEqual(['project-kickoff', 'stakeholder-mapping', 'interview-planning']);

    expect(() => resolveActivities(registry, pt, 'operate')).toThrow(/不在生命周期模板/);
  });

  it('UNKNOWN_ACTIVITY：stage_overrides 引用的类型专属活动未在 activities 中定义', async () => {
    const dir = fixture((d) => editYaml(path.join(d, PROJECT_TYPE_FILE), (doc) => delete doc.activities['dcmm-assessment']));
    const issues = await expectIssues(dir, 'UNKNOWN_ACTIVITY');
    expect(issues.find((i) => i.code === 'UNKNOWN_ACTIVITY')?.path).toBe('stage_overrides.investigate.default_activities[3]');
  });

  it('LIFECYCLE_REF：绑定的模板版本不存在', async () => {
    const dir = fixture((d) =>
      editYaml(path.join(d, PROJECT_TYPE_FILE), (doc) => {
        doc.lifecycle_template_id.version = '9.9.9';
      }),
    );
    await expectIssues(dir, 'LIFECYCLE_REF');
  });

  it('DOMAIN_REF：主主题与次要主题不存在', async () => {
    const dir = fixture((d) =>
      editYaml(path.join(d, PROJECT_TYPE_FILE), (doc) => {
        doc.domain_id = 'no-such-domain';
        doc.secondary_domain_ids = ['transformation-strategy', 'no-such-domain-2'];
      }),
    );
    const issues = await expectIssues(dir, 'DOMAIN_REF');
    expect(issues.filter((i) => i.code === 'DOMAIN_REF').length).toBe(2);
  });

  it('OVERRIDE_STAGE：覆盖了模板中不存在的阶段', async () => {
    const dir = fixture((d) => editYaml(path.join(d, PROJECT_TYPE_FILE), (doc) => (doc.stage_overrides.operate = { default_activities: [] })));
    await expectIssues(dir, 'OVERRIDE_STAGE');
  });

  it('STAGE_ORDER：删除 investigate 后 design 的前置阶段不满足', async () => {
    const dir = fixture((d) => editYaml(path.join(d, LIFECYCLE_FILE), (doc) => (doc.stages = doc.stages.filter((s: Doc) => s.stage_key !== 'investigate'))));
    await expectIssues(dir, 'STAGE_ORDER');
  });

  it('SKILL_REF：类型专属活动的 skill_hints 不在主题域 skill_ids 内', async () => {
    const dir = fixture((d) =>
      editYaml(path.join(d, PROJECT_TYPE_FILE), (doc) => {
        doc.activities['dcmm-assessment'].skill_hints = ['data-asset-audit', 'not-a-skill'];
      }),
    );
    const issues = await expectIssues(dir, 'SKILL_REF');
    expect(issues.find((i) => i.code === 'SKILL_REF')?.path).toBe('activities.dcmm-assessment.skill_hints[1]');
  });

  it('SKILL_REF：次要主题域的 skill_ids 同样可用于类型专属活动', async () => {
    const dir = fixture((d) => editYaml(path.join(d, PROJECT_TYPE_FILE), (doc) => (doc.activities['dcmm-assessment'].skill_hints = ['maturity-assessment'])));
    const registry = await loadRegistry(dir);
    expect(registry.projectTypes.get('data-governance-planning')!.activities['dcmm-assessment']?.skill_hints[0]).toBe('maturity-assessment');
  });

  it('UNKNOWN_STAGE：模板引用了未定义的元阶段', async () => {
    const dir = fixture((d) => editYaml(path.join(d, LIFECYCLE_FILE), (doc) => (doc.stages[0].stage_key = 'nonexistent')));
    await expectIssues(dir, 'UNKNOWN_STAGE');
  });

  it('UNKNOWN_ACTIVITY：模板 default_activities 引用了类型专属活动（模板与类型无关）', async () => {
    const dir = fixture((d) => editYaml(path.join(d, LIFECYCLE_FILE), (doc) => doc.stages[1].default_activities.push('dcmm-assessment')));
    const issues = await expectIssues(dir, 'UNKNOWN_ACTIVITY');
    expect(issues.find((i) => i.code === 'UNKNOWN_ACTIVITY')?.file).toBe(LIFECYCLE_FILE);
  });

  it('MISSING_FILE：缺少阶段定义文件', async () => {
    const dir = fixture((d) => rmSync(path.join(d, STAGES_FILE)));
    await expectIssues(dir, 'MISSING_FILE');
  });

  it('YAML_PARSE：YAML 语法错误', async () => {
    const dir = fixture((d) => writeFileSync(path.join(d, STAGES_FILE), 'stages: [unclosed\n'));
    await expectIssues(dir, 'YAML_PARSE');
  });

  it('DUPLICATE_ID：两个文件定义同一项目类型', async () => {
    const dir = fixture((d) => cpSync(path.join(d, PROJECT_TYPE_FILE), path.join(d, 'another-type.yaml')));
    await expectIssues(dir, 'DUPLICATE_ID');
  });

  it('SCHEMA：engagement_model 非法、required 非布尔', async () => {
    const dir = fixture((d) => {
      editYaml(path.join(d, PROJECT_TYPE_FILE), (doc) => (doc.engagement_model = 'unknown-model'));
      editYaml(path.join(d, LIFECYCLE_FILE), (doc) => (doc.stages[0].required = 'yes'));
    });
    const issues = await expectIssues(dir, 'SCHEMA');
    expect(issues.filter((i) => i.code === 'SCHEMA').map((i) => i.path).sort()).toEqual(['engagement_model', 'stages[0].required']);
  });

  it('问题聚合：多个相互独立的错误一次性报告，message 包含全部问题', async () => {
    const dir = fixture((d) =>
      editYaml(path.join(d, PROJECT_TYPE_FILE), (doc) => {
        doc.lifecycle_template_id.version = '9.9.9';
        doc.secondary_domain_ids = ['no-such-domain-2'];
        doc.activities['dcmm-assessment'].skill_hints = ['not-a-skill'];
      }),
    );
    const issues = await expectIssues(dir, 'LIFECYCLE_REF', 'DOMAIN_REF', 'SKILL_REF');
    expect(issues.length).toBe(3);
    try {
      await loadRegistry(dir);
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigLoadError);
      expect((e as Error).message).toMatch(/LIFECYCLE_REF/);
      expect((e as Error).message).toMatch(/DOMAIN_REF/);
      expect((e as Error).message).toMatch(/SKILL_REF/);
    }
  });
});

// 类型体系配置加载器：YAML 解析 → 结构校验 → 引用校验 → 注册表
// 对应规范：docs/PLATFORM_BLUEPRINT.md §6.1.5（加载顺序与解析规则）
//
// 配置根目录布局（rootDir 默认为 capabilities/project-types/）：
//   stages/stage-definitions.yaml   StageDefinition（平台内置）
//   domains/*.yaml                  CapabilityDomain
//   lifecycles/*.yaml               LifecycleTemplate
//   *.yaml                          ProjectType
//
// 任一问题即拒绝加载，所有问题聚合在 ConfigLoadError.issues 中一次性报告。

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import type {
  ActivityDef,
  CapabilityDomain,
  ConfigIssue,
  ConfigStatus,
  DefaultRole,
  EngagementModel,
  Gate,
  GateSeverity,
  IssueCode,
  LifecycleTemplate,
  ProjectType,
  Registry,
  StageDefinition,
  StageOverride,
  TemplateStage,
  TypeActivity,
} from './types.js';

const STAGES_FILE = 'stages/stage-definitions.yaml';
const ENGAGEMENT_MODELS: readonly EngagementModel[] = ['planning', 'assessment', 'implementation', 'accompany', 'presales', 'training'];
const STATUSES: readonly ConfigStatus[] = ['draft', 'active', 'deprecated'];
const SEVERITIES: readonly GateSeverity[] = ['block', 'warn'];

/** 配置加载失败；issues 为聚合后的全部问题 */
export class ConfigLoadError extends Error {
  readonly issues: ConfigIssue[];

  constructor(issues: ConfigIssue[]) {
    super(
      `配置加载失败，共 ${issues.length} 个问题：\n` +
        issues.map((i) => `  [${i.code}] ${i.file} ${i.path}：${i.message}`).join('\n'),
    );
    this.name = 'ConfigLoadError';
    this.issues = issues;
  }
}

/** 生命周期模板在注册表中的键 */
export function lifecycleKey(ref: { id: string; version: string }): string {
  return `${ref.id}@${ref.version}`;
}

class Issues {
  readonly list: ConfigIssue[] = [];

  add(code: IssueCode, file: string, path: string, message: string): void {
    this.list.push({ code, file, path, message });
  }
}

type Obj = Record<string, unknown>;

const isRecord = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const describe = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

// ── 结构校验辅助：类型不符时记录 SCHEMA 问题并返回 undefined / 安全默认值 ──

function reqString(v: unknown, file: string, p: string, issues: Issues): string | undefined {
  if (typeof v === 'string' && v.trim()) return v;
  issues.add('SCHEMA', file, p, `要求非空字符串，实际为 ${describe(v)}`);
  return undefined;
}

const optString = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function strArray(v: unknown, file: string, p: string, issues: Issues): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
    issues.add('SCHEMA', file, p, `要求字符串数组，实际为 ${describe(v)}`);
    return [];
  }
  return v as string[];
}

function boolValue(v: unknown, file: string, p: string, issues: Issues): boolean {
  if (typeof v === 'boolean') return v;
  issues.add('SCHEMA', file, p, `要求布尔值，实际为 ${describe(v)}`);
  return false;
}

function enumValue<T extends string>(v: unknown, allowed: readonly T[], file: string, p: string, issues: Issues): T | undefined {
  if (typeof v === 'string' && (allowed as readonly string[]).includes(v)) return v as T;
  issues.add('SCHEMA', file, p, `要求 ${allowed.join(' | ')}，实际为 ${describe(v)}`);
  return undefined;
}

function parseGates(v: unknown, file: string, p: string, issues: Issues): Gate[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) {
    issues.add('SCHEMA', file, p, `要求门禁数组，实际为 ${describe(v)}`);
    return [];
  }
  return v.flatMap((g, i) => {
    const gp = `${p}[${i}]`;
    if (!isRecord(g)) {
      issues.add('SCHEMA', file, gp, '门禁必须是对象');
      return [];
    }
    const rule = reqString(g.rule, file, `${gp}.rule`, issues);
    const severity = enumValue(g.severity, SEVERITIES, file, `${gp}.severity`, issues);
    const checker = reqString(g.checker, file, `${gp}.checker`, issues);
    return rule && severity && checker ? [{ rule, severity, checker }] : [];
  });
}

/** StageDefinition.default_activities：含 key 的通用活动 */
function parseActivities(v: unknown, file: string, p: string, issues: Issues): ActivityDef[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) {
    issues.add('SCHEMA', file, p, `要求活动数组，实际为 ${describe(v)}`);
    return [];
  }
  return v.flatMap((a, i) => {
    const ap = `${p}[${i}]`;
    if (!isRecord(a)) {
      issues.add('SCHEMA', file, ap, '活动必须是对象');
      return [];
    }
    const key = reqString(a.key, file, `${ap}.key`, issues);
    const name = reqString(a.name, file, `${ap}.name`, issues);
    const process_agent = reqString(a.process_agent, file, `${ap}.process_agent`, issues);
    if (!key || !name || !process_agent) return [];
    return [{ key, name, process_agent, skill_hints: strArray(a.skill_hints, file, `${ap}.skill_hints`, issues) }];
  });
}

/** ProjectType.activities：key → 类型专属活动 */
function parseTypeActivities(v: unknown, file: string, p: string, issues: Issues): Record<string, TypeActivity> {
  if (v === undefined || v === null) return {};
  if (!isRecord(v)) {
    issues.add('SCHEMA', file, p, `要求对象（活动 key → 定义），实际为 ${describe(v)}`);
    return {};
  }
  const out: Record<string, TypeActivity> = {};
  for (const [key, a] of Object.entries(v)) {
    const ap = `${p}.${key}`;
    if (!isRecord(a)) {
      issues.add('SCHEMA', file, ap, '活动必须是对象');
      continue;
    }
    const name = reqString(a.name, file, `${ap}.name`, issues);
    const process_agent = reqString(a.process_agent, file, `${ap}.process_agent`, issues);
    if (!name || !process_agent) continue;
    out[key] = { name, process_agent, skill_hints: strArray(a.skill_hints, file, `${ap}.skill_hints`, issues) };
  }
  return out;
}

/** ProjectType.stage_overrides：stage_key → 覆盖项 */
function parseStageOverrides(v: unknown, file: string, p: string, issues: Issues): Record<string, StageOverride> {
  if (v === undefined || v === null) return {};
  if (!isRecord(v)) {
    issues.add('SCHEMA', file, p, `要求对象（stage_key → 覆盖项），实际为 ${describe(v)}`);
    return {};
  }
  const out: Record<string, StageOverride> = {};
  for (const [stageKey, o] of Object.entries(v)) {
    const op = `${p}.${stageKey}`;
    if (!isRecord(o)) {
      issues.add('SCHEMA', file, op, '覆盖项必须是对象');
      continue;
    }
    const override: StageOverride = {};
    if (o.default_activities !== undefined) override.default_activities = strArray(o.default_activities, file, `${op}.default_activities`, issues);
    if (o.gates !== undefined) override.gates = parseGates(o.gates, file, `${op}.gates`, issues);
    if (o.expected_deliverables !== undefined) override.expected_deliverables = strArray(o.expected_deliverables, file, `${op}.expected_deliverables`, issues);
    out[stageKey] = override;
  }
  return out;
}

function parseStatus(v: unknown, file: string, issues: Issues): ConfigStatus | undefined {
  return enumValue(v, STATUSES, file, 'status', issues);
}

function parseStageDefinitions(raw: unknown, file: string, issues: Issues): StageDefinition[] {
  if (!isRecord(raw)) {
    issues.add('SCHEMA', file, '', `文件内容要求对象，实际为 ${describe(raw)}`);
    return [];
  }
  reqString(raw.version, file, 'version', issues);
  parseStatus(raw.status, file, issues);
  if (!Array.isArray(raw.stages)) {
    issues.add('SCHEMA', file, 'stages', '要求 StageDefinition 数组');
    return [];
  }
  return raw.stages.flatMap((s, i) => {
    const p = `stages[${i}]`;
    if (!isRecord(s)) {
      issues.add('SCHEMA', file, p, '阶段定义必须是对象');
      return [];
    }
    const key = reqString(s.key, file, `${p}.key`, issues);
    if (!key) return [];
    return [
      {
        key,
        name: reqString(s.name, file, `${p}.name`, issues) ?? key,
        purpose: optString(s.purpose) ?? '',
        optional_by_default: s.optional_by_default === undefined ? false : boolValue(s.optional_by_default, file, `${p}.optional_by_default`, issues),
        allowed_predecessors: strArray(s.allowed_predecessors, file, `${p}.allowed_predecessors`, issues),
        default_activities: parseActivities(s.default_activities, file, `${p}.default_activities`, issues),
        default_gates: parseGates(s.default_gates, file, `${p}.default_gates`, issues),
        default_deliverables: strArray(s.default_deliverables, file, `${p}.default_deliverables`, issues),
        entry_criteria: optString(s.entry_criteria) ?? '',
        exit_criteria: optString(s.exit_criteria) ?? '',
        handoff_schema: isRecord(s.handoff_schema) ? Object.fromEntries(Object.entries(s.handoff_schema).map(([k, v]) => [k, String(v)])) : {},
      },
    ];
  });
}

function parseDomain(raw: unknown, file: string, issues: Issues): CapabilityDomain | undefined {
  if (!isRecord(raw)) {
    issues.add('SCHEMA', file, '', `文件内容要求对象，实际为 ${describe(raw)}`);
    return undefined;
  }
  const id = reqString(raw.id, file, 'id', issues);
  const name = reqString(raw.name, file, 'name', issues);
  const status = parseStatus(raw.status, file, issues);
  const version = reqString(raw.version, file, 'version', issues);
  if (!id || !name || !status || !version) return undefined;
  return {
    id,
    name,
    name_en: optString(raw.name_en),
    description: optString(raw.description),
    reference_frameworks: strArray(raw.reference_frameworks, file, 'reference_frameworks', issues),
    agent_ids: strArray(raw.agent_ids, file, 'agent_ids', issues),
    skill_ids: strArray(raw.skill_ids, file, 'skill_ids', issues),
    knowledge_tags: strArray(raw.knowledge_tags, file, 'knowledge_tags', issues),
    icon: optString(raw.icon),
    sort_order: typeof raw.sort_order === 'number' ? raw.sort_order : undefined,
    status,
    version,
  };
}

function parseLifecycle(raw: unknown, file: string, issues: Issues): LifecycleTemplate | undefined {
  if (!isRecord(raw)) {
    issues.add('SCHEMA', file, '', `文件内容要求对象，实际为 ${describe(raw)}`);
    return undefined;
  }
  const id = reqString(raw.id, file, 'id', issues);
  const name = reqString(raw.name, file, 'name', issues);
  const version = reqString(raw.version, file, 'version', issues);
  const status = parseStatus(raw.status, file, issues);
  if (!id || !name || !version || !status) return undefined;

  const parallel_groups: string[][] = [];
  if (raw.parallel_groups !== undefined && raw.parallel_groups !== null) {
    if (!Array.isArray(raw.parallel_groups) || raw.parallel_groups.some((g) => !Array.isArray(g) || g.some((k) => typeof k !== 'string'))) {
      issues.add('SCHEMA', file, 'parallel_groups', '要求 string[][]');
    } else {
      parallel_groups.push(...(raw.parallel_groups as string[][]));
    }
  }

  if (!Array.isArray(raw.stages)) {
    issues.add('SCHEMA', file, 'stages', '要求 TemplateStage 数组');
    return undefined;
  }
  const stages: TemplateStage[] = raw.stages.flatMap((s, i) => {
    const p = `stages[${i}]`;
    if (!isRecord(s)) {
      issues.add('SCHEMA', file, p, '模板阶段必须是对象');
      return [];
    }
    const stage_key = reqString(s.stage_key, file, `${p}.stage_key`, issues);
    if (!stage_key) return [];
    return [
      {
        stage_key,
        required: boolValue(s.required, file, `${p}.required`, issues),
        default_activities: strArray(s.default_activities, file, `${p}.default_activities`, issues),
        gates: parseGates(s.gates, file, `${p}.gates`, issues),
        expected_deliverables: strArray(s.expected_deliverables, file, `${p}.expected_deliverables`, issues),
        handoff_outputs: strArray(s.handoff_outputs, file, `${p}.handoff_outputs`, issues),
      },
    ];
  });

  return {
    id,
    name,
    version,
    entry_criteria: optString(raw.entry_criteria),
    exit_criteria: optString(raw.exit_criteria),
    parallel_groups,
    stages,
    status,
  };
}

function parseDefaultRoles(v: unknown, file: string, issues: Issues): DefaultRole[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) {
    issues.add('SCHEMA', file, 'default_roles', `要求数组，实际为 ${describe(v)}`);
    return [];
  }
  return v.flatMap((r, i) => {
    const p = `default_roles[${i}]`;
    if (!isRecord(r)) {
      issues.add('SCHEMA', file, p, '角色配置必须是对象');
      return [];
    }
    const role = reqString(r.role, file, `${p}.role`, issues);
    const count = typeof r.count === 'number' ? r.count : undefined;
    if (count === undefined) issues.add('SCHEMA', file, `${p}.count`, `要求数字，实际为 ${describe(r.count)}`);
    if (!role || count === undefined) return [];
    return [{ role, count, responsibilities: strArray(r.responsibilities, file, `${p}.responsibilities`, issues) }];
  });
}

function parseProjectType(raw: unknown, file: string, issues: Issues): ProjectType | undefined {
  if (!isRecord(raw)) {
    issues.add('SCHEMA', file, '', `文件内容要求对象，实际为 ${describe(raw)}`);
    return undefined;
  }
  const id = reqString(raw.id, file, 'id', issues);
  const name = reqString(raw.name, file, 'name', issues);
  const domain_id = reqString(raw.domain_id, file, 'domain_id', issues);
  const engagement_model = enumValue(raw.engagement_model, ENGAGEMENT_MODELS, file, 'engagement_model', issues);
  const status = parseStatus(raw.status, file, issues);
  const version = reqString(raw.version, file, 'version', issues);

  let lifecycle_template_id: { id: string; version: string } | undefined;
  if (!isRecord(raw.lifecycle_template_id)) {
    issues.add('SCHEMA', file, 'lifecycle_template_id', '要求对象 { id, version }');
  } else {
    const lid = reqString(raw.lifecycle_template_id.id, file, 'lifecycle_template_id.id', issues);
    const lver = reqString(raw.lifecycle_template_id.version, file, 'lifecycle_template_id.version', issues);
    if (lid && lver) lifecycle_template_id = { id: lid, version: lver };
  }

  if (!id || !name || !domain_id || !engagement_model || !status || !version || !lifecycle_template_id) return undefined;

  return {
    id,
    name,
    domain_id,
    secondary_domain_ids: strArray(raw.secondary_domain_ids, file, 'secondary_domain_ids', issues),
    engagement_model,
    lifecycle_template_id,
    typical_scope: optString(raw.typical_scope),
    activities: parseTypeActivities(raw.activities, file, 'activities', issues),
    stage_overrides: parseStageOverrides(raw.stage_overrides, file, 'stage_overrides', issues),
    default_roles: parseDefaultRoles(raw.default_roles, file, issues),
    deliverable_pack_ids: strArray(raw.deliverable_pack_ids, file, 'deliverable_pack_ids', issues),
    eval_suite_id: optString(raw.eval_suite_id),
    status,
    version,
  };
}

/**
 * 加载并校验类型体系配置。
 * 加载顺序：stages → domains → lifecycles → project-types；任一问题即抛出 ConfigLoadError（聚合全部问题）。
 */
export async function loadRegistry(rootDir: string): Promise<Registry> {
  const issues = new Issues();
  const abs = (relPath: string) => path.join(rootDir, ...relPath.split('/'));

  async function readYaml(relPath: string): Promise<unknown> {
    let text: string;
    try {
      text = await readFile(abs(relPath), 'utf8');
    } catch (e) {
      issues.add('MISSING_FILE', relPath, '', `无法读取文件：${(e as Error).message}`);
      return undefined;
    }
    try {
      return YAML.parse(text) as unknown;
    } catch (e) {
      issues.add('YAML_PARSE', relPath, '', `YAML 解析失败：${(e as Error).message}`);
      return undefined;
    }
  }

  async function listYaml(dir: string): Promise<string[]> {
    const prefix = dir === '.' ? '' : `${dir}/`;
    let names: string[];
    try {
      names = await readdir(abs(dir));
    } catch (e) {
      issues.add('MISSING_FILE', dir, '', `无法读取目录：${(e as Error).message}`);
      return [];
    }
    return names
      .filter((n) => n.endsWith('.yaml') || n.endsWith('.yml'))
      .sort()
      .map((n) => `${prefix}${n}`);
  }

  // 1. StageDefinition（元阶段）
  const stageDefinitions = new Map<string, StageDefinition>();
  const stagesRaw = await readYaml(STAGES_FILE);
  if (stagesRaw !== undefined) {
    for (const def of parseStageDefinitions(stagesRaw, STAGES_FILE, issues)) {
      if (stageDefinitions.has(def.key)) issues.add('DUPLICATE_ID', STAGES_FILE, `stages.${def.key}`, `重复的阶段 key ${def.key}`);
      else stageDefinitions.set(def.key, def);
    }
  }

  // 2. CapabilityDomain（专业域）
  const domains = new Map<string, CapabilityDomain>();
  for (const file of await listYaml('domains')) {
    const raw = await readYaml(file);
    if (raw === undefined) continue;
    const domain = parseDomain(raw, file, issues);
    if (!domain) continue;
    if (domains.has(domain.id)) issues.add('DUPLICATE_ID', file, 'id', `重复的专业域 id ${domain.id}`);
    else domains.set(domain.id, domain);
  }

  // 3. LifecycleTemplate（生命周期模板，引用阶段 key）
  const lifecycles = new Map<string, LifecycleTemplate>();
  const lifecycleFiles = new Map<string, string>();
  for (const file of await listYaml('lifecycles')) {
    const raw = await readYaml(file);
    if (raw === undefined) continue;
    const lc = parseLifecycle(raw, file, issues);
    if (!lc) continue;
    const key = lifecycleKey(lc);
    if (lifecycles.has(key)) issues.add('DUPLICATE_ID', file, 'id', `重复的生命周期模板 ${key}`);
    else {
      lifecycles.set(key, lc);
      lifecycleFiles.set(key, file);
    }
  }

  // 4. ProjectType（项目类型，引用域与模板）
  const projectTypes = new Map<string, ProjectType>();
  const projectTypeFiles = new Map<string, string>();
  for (const file of await listYaml('.')) {
    const raw = await readYaml(file);
    if (raw === undefined) continue;
    const pt = parseProjectType(raw, file, issues);
    if (!pt) continue;
    if (projectTypes.has(pt.id)) issues.add('DUPLICATE_ID', file, 'id', `重复的项目类型 id ${pt.id}`);
    else {
      projectTypes.set(pt.id, pt);
      projectTypeFiles.set(pt.id, file);
    }
  }

  // ── 引用校验 ──

  // 生命周期模板 → 阶段 key、阶段顺序、通用活动
  for (const [key, lc] of lifecycles) {
    const file = lifecycleFiles.get(key)!;
    const prevKeys: string[] = [];
    lc.stages.forEach((st, i) => {
      const def = stageDefinitions.get(st.stage_key);
      if (!def) {
        issues.add('UNKNOWN_STAGE', file, `stages[${i}].stage_key`, `未定义的元阶段 ${st.stage_key}`);
      } else {
        const allowed = def.allowed_predecessors;
        const orderOk = allowed.length === 0 ? i === 0 : prevKeys.some((k) => allowed.includes(k));
        if (!orderOk) {
          issues.add(
            'STAGE_ORDER',
            file,
            `stages[${i}]`,
            `阶段 ${st.stage_key} 的合法前置为 [${allowed.join(', ') || '无（须为首阶段）'}]，实际前序为 [${prevKeys.join(', ')}]`,
          );
        }
        const generic = new Set(def.default_activities.map((a) => a.key));
        st.default_activities.forEach((act, j) => {
          if (!generic.has(act)) {
            issues.add(
              'UNKNOWN_ACTIVITY',
              file,
              `stages[${i}].default_activities[${j}]`,
              `活动 ${act} 不在阶段 ${st.stage_key} 的 StageDefinition.default_activities 中（生命周期模板与类型无关，只能引用通用活动）`,
            );
          }
        });
      }
      prevKeys.push(st.stage_key);
    });
  }

  // 项目类型 → 主题域、生命周期模板、阶段覆盖、活动、Skill
  for (const [id, pt] of projectTypes) {
    const file = projectTypeFiles.get(id)!;

    const primary = domains.get(pt.domain_id);
    if (!primary) issues.add('DOMAIN_REF', file, 'domain_id', `未定义的专业域 ${pt.domain_id}`);
    const secondary: CapabilityDomain[] = [];
    pt.secondary_domain_ids.forEach((d, i) => {
      const dom = domains.get(d);
      if (dom) secondary.push(dom);
      else issues.add('DOMAIN_REF', file, `secondary_domain_ids[${i}]`, `未定义的专业域 ${d}`);
    });

    // 类型专属活动的 skill_hints 须在主 / 次要主题域的 skill_ids 内
    if (primary) {
      const skills = new Set([primary, ...secondary].flatMap((d) => d.skill_ids));
      const domainList = [pt.domain_id, ...pt.secondary_domain_ids].join(', ');
      for (const [actKey, act] of Object.entries(pt.activities)) {
        act.skill_hints.forEach((s, i) => {
          if (!skills.has(s)) {
            issues.add('SKILL_REF', file, `activities.${actKey}.skill_hints[${i}]`, `Skill ${s} 不在主题域（${domainList}）的 skill_ids 中`);
          }
        });
      }
    }

    const lcKey = lifecycleKey(pt.lifecycle_template_id);
    const lc = lifecycles.get(lcKey);
    if (!lc) {
      issues.add('LIFECYCLE_REF', file, 'lifecycle_template_id', `无法解析生命周期模板 ${lcKey}（不存在或结构无效）`);
      continue;
    }

    // stage_overrides 的 key 必须是模板中存在的阶段
    const lcStageKeys = new Set(lc.stages.map((s) => s.stage_key));
    for (const stageKey of Object.keys(pt.stage_overrides)) {
      if (!lcStageKeys.has(stageKey)) {
        issues.add('OVERRIDE_STAGE', file, `stage_overrides.${stageKey}`, `生命周期模板 ${lcKey} 中不存在阶段 ${stageKey}`);
      }
    }

    // 覆盖后的活动清单须在 StageDefinition.default_activities ∪ ProjectType.activities 中解析
    //（未覆盖的阶段沿用模板清单，已在生命周期校验中保证）
    for (const st of lc.stages) {
      const def = stageDefinitions.get(st.stage_key);
      const override = pt.stage_overrides[st.stage_key];
      if (!def || !override?.default_activities) continue;
      const generic = new Set(def.default_activities.map((a) => a.key));
      override.default_activities.forEach((act, j) => {
        if (!generic.has(act) && !(act in pt.activities)) {
          issues.add(
            'UNKNOWN_ACTIVITY',
            file,
            `stage_overrides.${st.stage_key}.default_activities[${j}]`,
            `活动 ${act} 不在阶段 ${st.stage_key} 的 StageDefinition.default_activities ∪ ProjectType.activities 中`,
          );
        }
      });
    }
  }

  if (issues.list.length) throw new ConfigLoadError(issues.list);
  return { stageDefinitions, domains, lifecycles, projectTypes };
}

/**
 * 解析某项目类型在指定阶段的生效活动清单：
 * stage_overrides 覆盖模板 default_activities 后，逐项在 StageDefinition.default_activities ∪ ProjectType.activities 中解析。
 * 类型专属活动与通用活动 key 相同时以类型专属定义优先。
 */
export function resolveActivities(registry: Registry, type: ProjectType, stageKey: string): ActivityDef[] {
  const lc = registry.lifecycles.get(lifecycleKey(type.lifecycle_template_id));
  const stage = lc?.stages.find((s) => s.stage_key === stageKey);
  if (!stage) throw new Error(`阶段 ${stageKey} 不在生命周期模板 ${lifecycleKey(type.lifecycle_template_id)} 中`);

  const keys = type.stage_overrides[stageKey]?.default_activities ?? stage.default_activities;
  const generic = new Map((registry.stageDefinitions.get(stageKey)?.default_activities ?? []).map((a) => [a.key, a]));
  return keys.flatMap((key) => {
    const own = type.activities[key];
    if (own) return [{ key, ...own }];
    const g = generic.get(key);
    return g ? [g] : [];
  });
}

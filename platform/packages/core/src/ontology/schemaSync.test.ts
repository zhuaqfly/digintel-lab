// 围栏：seed/ontology/schema.json 与 schema.ts 的内置默认模式是同一份模式的两处副本，结构性字段不允许悄悄分叉
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_MATURITY_MODELS, DEFAULT_NODE_TYPES, DEFAULT_RELATION_TYPES, DEFAULT_RULES } from './schema.js';
import { ONTOLOGY_LAYERS, PHASE_KEYS } from './types.js';
import type { NodeTypeDef, RelationTypeDef } from './types.js';

// platform/packages/core/src/ontology/ → platform/packages/db/seed/ontology/
const SEED_FILE = fileURLToPath(new URL('../../../../packages/db/seed/ontology/schema.json', import.meta.url));

interface Seed {
  version: string;
  revisions: { version: string }[];
  layers: { key: string; name: string }[];
  nodeTypes: NodeTypeDef[];
  relationTypes: RelationTypeDef[];
  rules: { id: string; enabled: boolean; category: string; severity: string }[];
  maturityModels: { key: string }[];
}

const seed: Seed = JSON.parse(readFileSync(SEED_FILE, 'utf8'));

const nodeShape = (t: NodeTypeDef) => [t.key, t.name, t.layer, t.archimateRef, t.properties.map((p) => [p.name, p.label, p.datatype, p.required === true, p.multiple === true, p.enum ?? null, p.enumLabels ?? null, p.refType ?? null])];
const relationShape = (r: RelationTypeDef) => [r.key, r.name, r.from, r.to, r.pairs ?? null, r.spine === true];

/** 层内阅读顺序：因果 / 流向（先因后果、先上游后下游、先整体后部分）；两份副本都按此顺序展示 */
const LAYER_ORDER: Record<string, string[]> = {
  driver: ['driver', 'stakeholder', 'assessment', 'goal', 'outcome', 'principle', 'obligation'],
  business: ['capability', 'value_stream', 'process', 'scenario', 'business_object', 'organization_unit', 'policy'],
  solution: ['data', 'application', 'technology'],
  change: ['initiative', 'project'],
  measurement: ['indicator'],
  consulting: ['engagement', 'method', 'skill', 'deliverable'],
};

const layerOrder = (types: NodeTypeDef[]) => Object.fromEntries([...ONTOLOGY_LAYERS].map((k) => [k, types.filter((t) => t.layer === k).map((t) => t.key)]));

describe('种子模式与内置默认模式一致', () => {
  it('层：键与顺序一致，每个节点类型的层已定义', () => {
    expect(seed.layers.map((l) => l.key)).toEqual([...ONTOLOGY_LAYERS]);
    const layerKeys = new Set<string>(ONTOLOGY_LAYERS);
    for (const t of seed.nodeTypes) expect(layerKeys.has(t.layer), `${t.key} 的层 ${t.layer} 未定义`).toBe(true);
  });

  it('层内顺序：按因果 / 流向排列（先因后果、先上游后下游、先整体后部分）', () => {
    expect(layerOrder(seed.nodeTypes)).toEqual(LAYER_ORDER);
    expect(layerOrder(DEFAULT_NODE_TYPES)).toEqual(LAYER_ORDER);
  });

  it('节点类型：key / 名称 / 所属层 / 架构参考 / 属性形状与顺序一致', () => {
    expect(seed.nodeTypes.map(nodeShape)).toEqual(DEFAULT_NODE_TYPES.map(nodeShape));
  });

  it('属性：都有中文显示名；枚举值都有中文名（表单与对象目录不显示英文键）', () => {
    for (const p of DEFAULT_NODE_TYPES.flatMap((t) => t.properties)) {
      expect(p.label, `${p.name} 缺少 label`).toMatch(/\p{Script=Han}/u);
      for (const v of p.enum ?? []) expect(p.enumLabels?.[v], `${p.name}.${v} 缺少 enumLabels`).toBeTruthy();
    }
  });

  it('关系类型：key / 名称 / 端点 / 精确组合与顺序一致', () => {
    expect(seed.relationTypes.map(relationShape)).toEqual(DEFAULT_RELATION_TYPES.map(relationShape));
  });

  it('规则：id / 启用 / 类别 / 级别一致', () => {
    expect(seed.rules.map((r) => [r.id, r.enabled, r.category, r.severity])).toEqual(DEFAULT_RULES.map((r) => [r.id, r.enabled, r.category, r.severity]));
  });

  it('成熟度模型：key 一致', () => {
    expect(seed.maturityModels.map((m) => m.key)).toEqual(DEFAULT_MATURITY_MODELS.map((m) => m.key));
  });

  it('版本：种子模式与内置默认模式同步升级，修订记录按版本倒序', () => {
    expect(seed.version).toBe('0.5.3');
    expect(seed.revisions.map((r: { version: string }) => r.version)).toEqual([...seed.revisions].map((r: { version: string }) => r.version).sort((a: string, b: string) => (a < b ? 1 : -1)));
  });
});

describe('参考本体种子数据（技能由 SKILL.md 生成，交付物与技能共用六阶段）', () => {
  const REF_FILE = fileURLToPath(new URL('../../../../packages/db/seed/ontology/reference.json', import.meta.url));
  const ref: { nodes: { id: string; type: string; name: string; attrs?: Record<string, unknown> }[]; edges: { from: string; to: string; type: string }[] } = JSON.parse(readFileSync(REF_FILE, 'utf8'));
  const skills = ref.nodes.filter((n) => n.type === 'skill');
  const phases = new Set<string>(PHASE_KEYS);

  it('技能：32 个节点，id 以 ref.skill. 开头，阶段合法或为空（通用技能），带版本号', () => {
    expect(skills).toHaveLength(32);
    expect(new Set(skills.map((s) => s.id)).size).toBe(32);
    for (const s of skills) {
      expect(s.id.startsWith('ref.skill.')).toBe(true);
      expect(phases.has(String(s.attrs?.phase)) || s.attrs?.phase === undefined).toBe(true);
      expect(typeof s.attrs?.version).toBe('string');
    }
  });

  it('实现为：方法的 skillIds 已全部改为 implemented_by 边，边指向存在的技能', () => {
    expect(ref.nodes.filter((n) => n.type === 'method' && n.attrs?.skillIds !== undefined)).toEqual([]);
    const edges = ref.edges.filter((e) => e.type === 'implemented_by');
    expect(edges.length).toBeGreaterThan(0);
    const byId = new Map(ref.nodes.map((n) => [n.id, n]));
    for (const e of edges) {
      expect(byId.get(e.from)?.type).toBe('method');
      expect(byId.get(e.to)?.type).toBe('skill');
    }
  });

  it('交付物：所属阶段与技能阶段是同一套六阶段枚举', () => {
    const deliverables = ref.nodes.filter((n) => n.type === 'deliverable');
    expect(deliverables.length).toBeGreaterThan(0);
    for (const d of deliverables) expect(phases.has(String(d.attrs?.stage)), `${d.id} 的阶段 ${d.attrs?.stage}`).toBe(true);
    const skillPhase = DEFAULT_NODE_TYPES.find((t) => t.key === 'skill')?.properties.find((p) => p.name === 'phase');
    const deliverableStage = DEFAULT_NODE_TYPES.find((t) => t.key === 'deliverable')?.properties.find((p) => p.name === 'stage');
    expect(deliverableStage?.enum).toEqual(skillPhase?.enum);
    expect(deliverableStage?.enumLabels).toEqual(skillPhase?.enumLabels);
  });
});

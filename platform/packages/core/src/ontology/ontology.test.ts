// 本体模块测试：以仓库内种子（参考本体 + 湖北交投企业图）为基线断言零问题，再用合成图覆盖各规则与 ROI 数值
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { engagementCoverage, indexGraph, mergeGraphs, outcomeChains, priorityMatrix, valueView } from './graph.js';
import { evaluateRoi, summarizeRoi } from './roi.js';
import { parseOntologySchema, parseOntologySeed, roiProblems } from './schema.js';
import { findCycle, validateEngagement, validateGraph } from './validate.js';
import type { OntologyEdge, OntologyGraph, OntologyNode, RelationType } from './types.js';

// platform/packages/core/src/ontology/ → platform/packages/db/seed/ontology/
const SEED_DIR = fileURLToPath(new URL('../../../../packages/db/seed/ontology/', import.meta.url));
const read = (file: string): unknown => JSON.parse(readFileSync(SEED_DIR + file, 'utf8'));

function loadSchema() {
  const result = parseOntologySchema(read('schema.json'));
  expect(result.issues).toEqual([]);
  return result.value!;
}

/** 参考本体 + 湖北交投企业图合并后的完整图 */
function loadGraph(): OntologyGraph {
  const schema = loadSchema();
  const ref = parseOntologySeed(read('reference.json'), null);
  const hbjt = parseOntologySeed(read('hbjt.json'), 'hbjt');
  expect(ref.issues).toEqual([]);
  expect(hbjt.issues).toEqual([]);
  return mergeGraphs(schema, ref.value!, hbjt.value!);
}

const ROI: OntologyNode['roi'] = { investment: 100, annualCost: 10, horizonYears: 3, discountRate: 0.05, benefits: [{ category: 'cost', description: '节约', annual: 50, attribution: 0.5 }] };

/** 满足全部规则的最小图：覆盖 21 种类型与 28 种关系 */
function goodGraph(): OntologyGraph {
  const N = (id: string, type: OntologyNode['type'], name: string, attrs: Record<string, unknown> = {}, extra: Partial<OntologyNode> = {}): OntologyNode => ({ id, type, name, status: 'confirmed', attrs, ...extra });
  const nodes: OntologyNode[] = [
    N('d', 'driver', '驱动力', { kind: 'external', direction: 'threat' }),
    N('s', 'stakeholder', '干系人', { category: 'regulator' }),
    N('a', 'assessment', '评估', { kind: 'gap' }),
    N('pr', 'principle', '原则', { statement: '数据即资产' }),
    N('ob', 'obligation', '合规要求', { issuer: '全国人大常委会' }),
    N('pol', 'policy', '治理机制', { kind: 'mechanism' }),
    N('g', 'goal', '战略目标'),
    N('o', 'outcome', '成效'),
    N('ind', 'indicator', '指标', { kind: 'lagging' }),
    N('c', 'capability', '能力', { l1: '能力域' }, { maturity: { model: 'capability', current: 2, target: 4 } }),
    N('vs', 'value_stream', '价值流', { stages: ['受理', '处理', '反馈'] }),
    N('sc', 'scenario', '场景'),
    N('bo', 'business_object', '业务对象'),
    N('data', 'data', '数据', { category: 'master' }),
    N('app', 'application', '应用', { kind: 'platform' }),
    N('p', 'process', '流程'),
    N('org', 'organization_unit', '组织单元'),
    N('n', 'initiative', '举措', { phase: 'pilot', horizon: '0-6m' }, { roi: ROI }),
    N('pj', 'project', '项目'),
    N('dl', 'deliverable', '交付物', { stage: 'design' }),
    N('m', 'method', '方法'),
  ];
  const E = (fromId: string, toId: string, type: RelationType): OntologyEdge => ({ fromId, toId, type });
  const edges = [
    E('s', 'd', 'concerns'),
    E('d', 'a', 'triggers'),
    E('g', 'a', 'based_on'),
    E('a', 'c', 'identifies_gap'),
    E('g', 'o', 'intends'),
    E('c', 'o', 'supports'),
    E('g', 'c', 'requires'),
    E('o', 'ind', 'measured_by'),
    E('vs', 'c', 'includes_capability'),
    E('sc', 'c', 'uses_capability'),
    E('c', 'bo', 'uses_object'),
    E('org', 'c', 'responsible_for'),
    E('c', 'p', 'realized_by'),
    E('bo', 'data', 'materialized_as'),
    E('p', 'data', 'uses_data'),
    E('app', 'p', 'supports_process'),
    E('app', 'data', 'uses_data'),
    E('pol', 'c', 'constrains'),
    E('pr', 'g', 'constrains'),
    E('ob', 'app', 'constrains'),
    E('pol', 'ob', 'satisfies'),
    E('pol', 'a', 'mitigates'),
    E('a', 'o', 'affects'),
    E('n', 'pj', 'decomposes'),
    E('pj', 'app', 'builds'),
    E('pj', 'c', 'strengthens'),
    E('n', 'o', 'contributes_to'),
    E('ind', 'c', 'measures'),
    E('pj', 'dl', 'delivers'),
    E('m', 'dl', 'guides'),
    E('c', 'app', 'depends_on'),
  ];
  return { schema: loadSchema(), nodes, edges };
}

const withoutEdge = (g: OntologyGraph, type: RelationType, fromId?: string): OntologyGraph => ({ ...g, edges: g.edges.filter((e) => !(e.type === type && (fromId === undefined || e.fromId === fromId))) });
const patchNode = (g: OntologyGraph, id: string, patch: Partial<OntologyNode>): OntologyGraph => ({ ...g, nodes: g.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });
const codes = (g: OntologyGraph, rule?: string) => validateGraph(g).filter((i) => !rule || i.rule === rule).map((i) => `${i.code}:${i.rule ?? ''}`);

describe('种子图', () => {
  it('模式定义、参考本体与企业图合并后零问题', () => {
    const g = loadGraph();
    expect(g.schema.nodeTypes).toHaveLength(24);
    expect(g.schema.relationTypes).toHaveLength(36);
    expect(g.schema.rules).toHaveLength(13);
    expect(g.nodes.filter((n) => n.enterpriseId !== 'hbjt')).toHaveLength(g.nodes.filter((n) => n.id.startsWith('ref.')).length);
    expect(validateGraph(g)).toEqual([]);
  });

  it('互动复盘的诊断范围全部可达', () => {
    const g = loadGraph();
    const idx = indexGraph(g);
    // 种子图不再内置演示互动：从企业图中取「举措 → 项目 → 强化能力」链构造一条互动，验证校验与覆盖计算
    const strengthens = g.edges.find((e) => e.type === 'strengthens' && idx.nodeMap.get(e.fromId)?.type === 'project' && idx.nodeMap.get(e.toId)?.type === 'capability');
    const initiative = g.edges.find((e) => e.type === 'decomposes' && e.toId === strengthens!.fromId)!.fromId;
    const engagement = { name: '测试互动', diagnosis: [strengthens!.toId], planning: [initiative] };
    expect(validateEngagement(g, engagement)).toEqual([]);
    expect(engagementCoverage(idx, engagement).coverage).toBe(1);
    // 诊断节点没有被规划举措下的项目覆盖时覆盖率为 0
    expect(engagementCoverage(idx, { ...engagement, planning: [] }).coverage).toBe(0);
  });

  it('优先级矩阵覆盖全部评估并按影响面降序；成效链把目标、指标、能力、举措串到成效', () => {
    const idx = indexGraph(loadGraph());
    const matrix = priorityMatrix(idx);
    expect(matrix).toHaveLength(idx.graph.nodes.filter((n) => n.type === 'assessment').length);
    expect(matrix.map((e) => e.impact)).toEqual(matrix.map((e) => e.impact).sort((a, b) => b - a));
    for (const e of matrix) {
      expect(e.difficulty).toBeLessThanOrEqual(5);
      expect(['速赢', '重点攻关', '顺手做', '暂缓']).toContain(e.quadrant);
      expect(e.capabilities.every((c) => c.type === 'capability')).toBe(true);
    }
    const chains = outcomeChains(idx);
    expect(chains.length).toBeGreaterThan(0);
    for (const c of chains) {
      expect(c.outcome.type).toBe('outcome');
      expect(c.goals.length + c.capabilities.length).toBeGreaterThan(0);
      expect(c.indicators.every((n) => n.type === 'indicator')).toBe(true);
    }
  });

  it('价值视图：成效 ← 举措（NPV）→ 项目 → 交付物，标出未回应 / 未交付并汇总去重', () => {
    const idx = indexGraph(loadGraph());
    const view = valueView(idx);
    expect(view.rows).toHaveLength(idx.graph.nodes.filter((n) => n.type === 'outcome').length);
    expect(view.summary.outcomes).toBe(view.rows.length);
    // 未回应的成效排在最前
    const flags = view.rows.map((r) => r.addressed);
    expect(flags).toEqual([...flags].sort((a, b) => Number(a) - Number(b)));
    for (const row of view.rows) {
      expect(row.addressed).toBe(row.initiatives.length > 0);
      for (const i of row.initiatives) {
        expect(i.node.type).toBe('initiative');
        if (i.node.roi) expect(i.npv).toBeCloseTo(evaluateRoi(i.node.roi).npv, 6);
        for (const p of i.projects) {
          expect(p.node.type).toBe('project');
          for (const d of p.deliverables) {
            expect(d.node.type).toBe('deliverable');
            expect(d.artifacts).toBe(0);
          }
        }
      }
    }
    // 湖北交投：举措贡献到参考本体中的成效，这些成效都被回应；链上至少有一个项目交付了交付物
    const withHbjt = view.rows.filter((r) => r.initiatives.some((i) => i.node.enterpriseId === 'hbjt'));
    expect(withHbjt.length).toBeGreaterThan(0);
    expect(withHbjt.every((r) => r.addressed)).toBe(true);
    const sampleRow = view.rows.find((r) => r.deliverables.length)!;
    const sample = sampleRow.deliverables[0];
    const counted = valueView(idx, { [sample.node.id]: 3 });
    expect(counted.rows.find((r) => r.outcome.id === sampleRow.outcome.id)!.deliverables.find((d) => d.node.id === sample.node.id)!.artifacts).toBe(3);
    expect(counted.summary.delivered).toBeGreaterThanOrEqual(1);
    // 汇总按节点去重，不会因一项举措贡献多个成效而重复计数
    expect(counted.summary.initiatives).toBe(new Set(view.rows.flatMap((r) => r.initiatives.map((i) => i.node.id))).size);
  });
});

describe('合成图规则', () => {
  it('最小合法图零问题', () => {
    expect(validateGraph(goodGraph())).toEqual([]);
  });

  it('结构基数与业务规则逐条触发', () => {
    expect(codes(withoutEdge(goodGraph(), 'based_on'), 'goal-based-on-assessment')).toEqual(['ONTOLOGY_RULE:goal-based-on-assessment']);
    expect(codes(withoutEdge(goodGraph(), 'intends'), 'goal-intends-outcome')).toEqual(['ONTOLOGY_RULE:goal-intends-outcome']);
    expect(codes(withoutEdge(goodGraph(), 'supports'), 'outcome-supported-by-capability')).toEqual(['ONTOLOGY_RULE:outcome-supported-by-capability']);
    expect(codes(withoutEdge(goodGraph(), 'measured_by'), 'outcome-measured-by')).toEqual(['ONTOLOGY_RULE:outcome-measured-by']);
    expect(codes(withoutEdge(goodGraph(), 'materialized_as'), 'business-object-materialized')).toEqual(['ONTOLOGY_RULE:business-object-materialized']);
    expect(codes(withoutEdge(goodGraph(), 'satisfies'), 'obligation-satisfied')).toEqual(['ONTOLOGY_RULE:obligation-satisfied']);
    expect(codes(withoutEdge(goodGraph(), 'decomposes'), 'project-belongs-to-initiative')).toEqual(['ONTOLOGY_RULE:project-belongs-to-initiative']);
    expect(codes(withoutEdge(goodGraph(), 'builds'), 'project-builds-solution')).toEqual(['ONTOLOGY_RULE:project-builds-solution']);
    expect(codes(withoutEdge(goodGraph(), 'strengthens'), 'project-strengthens-capability')).toEqual(['ONTOLOGY_RULE:project-strengthens-capability']);
    // 一个项目被两个举措分解
    const g = goodGraph();
    expect(codes({ ...g, edges: [...g.edges, { fromId: 'n', toId: 'pj', type: 'decomposes' }] }, 'project-belongs-to-initiative')).toEqual(['ONTOLOGY_RULE:project-belongs-to-initiative']);
    // 指标既未被成效度量也未度量能力 / 举措
    expect(codes(withoutEdge(withoutEdge(g, 'measured_by'), 'measures'), 'indicator-referenced')).toEqual(['ONTOLOGY_RULE:indicator-referenced']);
    expect(codes(patchNode(g, 'n', { roi: undefined }), 'initiative-roi')).toEqual(['ONTOLOGY_RULE:initiative-roi']);
    expect(validateGraph(g, { skipRules: true }).filter((i) => i.rule === 'initiative-roi')).toEqual([]);
  });

  it('类型、属性形状与成熟度问题', () => {
    // 类型未定义：节点本身报类型错误，其出边因起点类型无效再报端点错误
    const unknown = validateGraph(patchNode(goodGraph(), 'g', { type: 'unknown_type' }));
    expect(unknown.filter((i) => i.nodeId === 'g' && !i.rule).map((i) => i.code)).toEqual(['ONTOLOGY_TYPE']);
    expect(unknown.filter((i) => i.edgeId).every((i) => i.code === 'ONTOLOGY_TYPE')).toBe(true);
    // patchNode 整体替换 attrs：枚举非法 + 必填 direction 缺失
    expect(codes(patchNode(goodGraph(), 'd', { attrs: { kind: 'budget', direction: 'threat' } }))).toEqual(['ONTOLOGY_TYPE:node-properties']);
    expect(codes(patchNode(goodGraph(), 'c', { attrs: { l1: '' } }))).toEqual(['ONTOLOGY_TYPE:node-properties']);
    expect(codes(patchNode(goodGraph(), 'vs', { attrs: { stages: '受理' } }))).toEqual(['ONTOLOGY_TYPE:node-properties']);
    expect(codes(patchNode(goodGraph(), 'c', { maturity: undefined }))).toEqual(['ONTOLOGY_TYPE:capability-maturity']);
    // DCMM 有维度：缺 dimension / 维度不存在 / 等级越界 / 目标低于现状 / 模型不适用
    expect(codes(patchNode(goodGraph(), 'c', { maturity: { model: 'dcmm', current: 2 } }))).toHaveLength(1);
    expect(codes(patchNode(goodGraph(), 'c', { maturity: { model: 'dcmm', dimension: 'budget', current: 2 } }))).toHaveLength(1);
    expect(codes(patchNode(goodGraph(), 'c', { maturity: { model: 'dcmm', dimension: 'data-quality', current: 6 } }))).toHaveLength(1);
    expect(codes(patchNode(goodGraph(), 'c', { maturity: { model: 'dcmm', dimension: 'data-quality', current: 3, target: 2 } }))).toHaveLength(1);
    expect(codes(patchNode(goodGraph(), 'c', { maturity: { model: 'dcmm', dimension: 'data-quality', current: 3, target: 4 } }))).toEqual([]);
    // DCMM 只适用于业务能力，不能挂在数据对象上
    expect(codes(patchNode(goodGraph(), 'data', { maturity: { model: 'dcmm', dimension: 'data-quality', current: 3 } }))).toEqual(['ONTOLOGY_TYPE:maturity-applies-to']);
    expect(codes(patchNode(goodGraph(), 'c', { maturity: { model: 'capability', current: 2, target: 3 } }))).toEqual([]);
  });

  it('边引用与端点类型', () => {
    const g = goodGraph();
    expect(codes({ ...g, edges: [...g.edges, { fromId: 'a', toId: 'missing', type: 'affects' }] })).toEqual(['ONTOLOGY_REF:']);
    expect(codes({ ...g, edges: [...g.edges, { fromId: 'd', toId: 'o', type: 'intends' as RelationType }] })).toEqual(['ONTOLOGY_TYPE:']);
    expect(codes({ ...g, edges: [...g.edges, { fromId: 'g', toId: 'c', type: 'affects' as RelationType }] })).toEqual(['ONTOLOGY_TYPE:']);
    expect(codes({ ...g, nodes: [...g.nodes, { ...g.nodes[1]! }] })).toEqual(['ONTOLOGY_TYPE:']);
  });

  it('依赖成环与 findCycle', () => {
    const g = goodGraph();
    // 应用 → 数据 不是 depends_on 允许的端点组合
    expect(codes({ ...g, edges: [...g.edges, { fromId: 'app', toId: 'data', type: 'depends_on' as RelationType }] })).toEqual(['ONTOLOGY_TYPE:']);
    const n2 = { ...g.nodes.find((n) => n.id === 'c')!, id: 'c2', name: '能力 2' };
    const ring = { ...g, nodes: [...g.nodes, n2], edges: [...g.edges, { fromId: 'c', toId: 'c2', type: 'depends_on' as RelationType }, { fromId: 'c2', toId: 'c', type: 'depends_on' as RelationType }] };
    expect(codes(ring)).toEqual(['ONTOLOGY_CYCLE:depends-on-acyclic']);
    expect(findCycle(ring.nodes, ring.edges, ['depends_on'])).toEqual(['c', 'c2', 'c']);
    expect(findCycle(ring.nodes, [{ fromId: 'a', toId: 'b' }, { fromId: 'b', toId: 'c' }, { fromId: 'a', toId: 'c' }], ['depends_on'])).toBeNull();
  });

  it('互动：诊断节点类型 / 存在性 / 可达性', () => {
    const g = goodGraph();
    expect(validateEngagement(g, { name: '复盘', diagnosis: ['a', 'c', 'app'], planning: ['n'] })).toEqual([]);
    expect(validateEngagement(g, { name: '复盘', diagnosis: ['o'], planning: ['n'] }).map((i) => i.code)).toEqual(['ONTOLOGY_TYPE']);
    expect(validateEngagement(g, { name: '复盘', diagnosis: ['missing'], planning: ['n'] }).map((i) => i.code)).toEqual(['ONTOLOGY_REF']);
    expect(validateEngagement(g, { name: '复盘', diagnosis: ['a'], planning: ['o'] }).map((i) => i.code)).toEqual(['ONTOLOGY_TYPE']);
    // 归属的咨询项目节点：不存在或不是 engagement 均为错误
    expect(validateEngagement(g, { name: '复盘', nodeId: 'pj', diagnosis: ['a'], planning: ['n'] }).map((i) => i.code)).toEqual(['ONTOLOGY_TYPE']);
    expect(validateEngagement(g, { name: '复盘', nodeId: 'missing', diagnosis: ['a'], planning: ['n'] }).map((i) => i.code)).toEqual(['ONTOLOGY_REF']);
    expect(validateEngagement({ ...g, nodes: [...g.nodes, { id: 'e', type: 'engagement', name: '咨询项目', status: 'confirmed', attrs: {} }] }, { name: '复盘', nodeId: 'e', diagnosis: ['a'], planning: ['n'] })).toEqual([]);
    // 项目不建设任何 IT 架构层对象时，数据对象不可达；评估经 identifies_gap → 能力仍可达
    const weak = withoutEdge(g, 'builds');
    expect(validateEngagement(weak, { name: '复盘', diagnosis: ['a', 'c', 'data'], planning: ['n'] }).map((i) => i.nodeId)).toEqual(['data']);
  });

  it('parseOntologySeed 对坏输入聚合问题', () => {
    const result = parseOntologySeed({ nodes: [{ id: 'a' }, { id: 'b', type: 'x', name: 'n', status: 'confirmed' }], edges: [{ from: 'b', to: 'c', type: 'nope' }], engagements: [{ name: 'g' }] });
    expect(result.issues.map((i) => i.message)).toEqual(['节点需含 id / type / name：{"id":"a"}', '边 b→c 的关系类型 nope 未定义', '互动需含 name / diagnosis / planning：g']);
    expect(result.value!.nodes[0]).toMatchObject({ id: 'b', status: 'confirmed', enterpriseId: null });
    expect(parseOntologySeed('x').issues).toHaveLength(1);
  });

  it('parseOntologySchema 回退内置默认并报告端点错误', () => {
    const minimal = parseOntologySchema({ ontologyId: 'x', version: '1', status: 'active', name: 'X' });
    expect(minimal.issues).toEqual([]);
    expect(minimal.value!.nodeTypes).toHaveLength(24);
    expect(minimal.value!.relationTypes).toHaveLength(36);
    expect(minimal.value!.rules).toHaveLength(13);
    const bad = parseOntologySchema({ ontologyId: 'x', version: '1', status: 'active', name: 'X', nodeTypes: [{ key: 'a', name: 'A', layer: 'nope' }], relationTypes: [{ key: 'intends', from: ['goal'], to: ['ghost'] }] });
    expect(bad.issues.map((i) => i.message)).toEqual(['nodeTypes.a：节点类型需含 key / name / layer（driver | business | solution | change | measurement | consulting）', 'relationTypes：关系 intends 的端点类型 ghost 未定义']);
    expect(parseOntologySchema({ ontologyId: '', status: 'active' }).issues).toHaveLength(3);
  });
});

describe('ROI', () => {
  it('年净收益、NPV、IRR、回收期与年度 ROI 按公式计算', () => {
    // 收费稽核智能复核：投入 600，年运营成本 120，追缴 900 × 归因 0.6 → 年净收益 420
    const r = evaluateRoi({ investment: 600, annualCost: 120, horizonYears: 5, discountRate: 0.05, benefits: [{ category: 'revenue', description: '追缴', annual: 900, attribution: 0.6 }] });
    expect(r.annualBenefit).toBe(540);
    expect(r.annualNet).toBe(420);
    expect(r.npv).toBe(Math.round((-600 + 420 * (1 - Math.pow(1.05, -5)) / 0.05) * 100) / 100);
    expect(r.npv).toBeGreaterThan(1200);
    expect(r.paybackYear).toBe(1.43);
    expect(r.cumulative).toEqual([-180, 240, 660, 1080, 1500]);
    expect(r.roi[0]).toBe(0.75);
    expect(r.irr).toBeGreaterThan(0.6);
    // NPV 在 IRR 处为 0（IRR 保留 3 位小数，允许万元级误差）
    const atIrr = r.cashflows.reduce((s, c, t) => s + c / Math.pow(1 + r.irr!, t), 0);
    expect(Math.abs(atIrr)).toBeLessThan(1);
  });

  it('概率折算、负收益与不存在 IRR 的情况', () => {
    const r = evaluateRoi({ investment: 100, annualCost: 50, horizonYears: 3, benefits: [{ category: 'risk', description: '风险', annual: 100, attribution: 0.5, probability: 0.8 }] });
    expect(r.annualBenefit).toBe(40);
    expect(r.annualNet).toBe(-10);
    expect(r.irr).toBeNull();
    expect(r.paybackYear).toBeNull();
    expect(r.npv).toBeLessThan(0);
    expect(evaluateRoi({ ...ROI, investment: 10 }).paybackYear).toBe(0.67);
  });

  it('组合汇总与完整性检查', () => {
    const s = summarizeRoi([
      { roi: { investment: 600, annualCost: 120, horizonYears: 5, discountRate: 0.05, benefits: [{ category: 'revenue', description: 'a', annual: 900, attribution: 0.6 }] } },
      { roi: { investment: 800, annualCost: 150, horizonYears: 5, discountRate: 0.05, benefits: [{ category: 'cost', description: 'b', annual: 700, attribution: 0.7 }] } },
    ]);
    expect(s).toMatchObject({ count: 2, investment: 1400, annualBenefit: 1030, annualNet: 760, paybackYear: 1.84 });
    expect(s.npv).toBeGreaterThan(1500);
    expect(s.irr).not.toBeNull();
    expect(s.irr!).toBeGreaterThan(0);
    expect(roiProblems(undefined)).toEqual(['缺少 ROI 模型']);
    expect(roiProblems({ investment: 0, annualCost: -1, horizonYears: 0, benefits: [] })).toEqual(['investment 须大于 0', 'annualCost 须不小于 0', 'horizonYears 须为 1–30 的整数', '至少一项收益']);
    expect(roiProblems({ investment: 1, annualCost: 0, horizonYears: 5, benefits: [{ category: 'other', annual: 0, attribution: 2, probability: 0 }] })).toEqual([
      'benefits[0].category 须为 revenue | cost | capital | risk | efficiency',
      'benefits[0].annual 须大于 0',
      'benefits[0].attribution 须在 (0, 1] 内',
      'benefits[0].probability 须在 (0, 1] 内',
    ]);
  });

  it('湖北交投举措全部有完整 ROI 且组合为正', () => {
    const g = loadGraph();
    const initiatives = g.nodes.filter((n) => n.type === 'initiative' && n.enterpriseId === 'hbjt');
    expect(initiatives.length).toBeGreaterThan(0);
    const s = summarizeRoi(initiatives as { roi: NonNullable<OntologyNode['roi']> }[]);
    expect(s.npv).toBeGreaterThan(0);
    expect(s.irr).toBeGreaterThan(0);
    expect(s.paybackYear).not.toBeNull();
  });
});

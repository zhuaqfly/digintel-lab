// 战略蓝图聚合的纯函数测试：图层对象数（本企业 / 参考库）、能力成熟度均值、主线环节、层间联系按起止层过滤、度量轴
import { describe, expect, it } from 'vitest';
import { blueprint, heatColor } from './blueprint';
import type { Node, Payload } from './types';

const node = (id: string, type: string, enterpriseId: string | null, maturity?: Node['maturity']): Node => ({ id, type, name: id, enterpriseId, status: 'confirmed', maturity });
const edge = (fromId: string, toId: string, type: string) => ({ fromId, toId, type });

function payload(nodes: Node[], edges: ReturnType<typeof edge>[]): Payload {
  const layers = [
    { key: 'driver', name: '战略动因层', description: '为什么转' },
    { key: 'business', name: '业务架构层', description: '做什么' },
    { key: 'solution', name: 'IT 架构层', description: '靠什么实现' },
    { key: 'change', name: '变革实施层', description: '怎么落地' },
    { key: 'measurement', name: '度量层', description: '怎么度量' },
    { key: 'consulting', name: '咨询过程层', description: '怎么交付' },
  ];
  const nodeTypes = [
    ['driver', '驱动力', 'driver'],
    ['assessment', '评估', 'driver'],
    ['goal', '战略目标', 'driver'],
    ['capability', '业务能力', 'business'],
    ['business_object', '业务对象', 'business'],
    ['data', '数据资产', 'solution'],
    ['application', '应用系统', 'solution'],
    ['initiative', '举措', 'change'],
    ['project', '项目', 'change'],
    ['indicator', '指标', 'measurement'],
    ['engagement', '咨询项目', 'consulting'],
    ['deliverable', '交付物', 'consulting'],
  ].map(([key, name, layer]) => ({ key, name, layer, archimateRef: '', properties: [] }));
  const views = { value: { summary: { outcomes: 0, addressed: 0, initiatives: 0, projects: 0, deliverables: 2, delivered: 1 } } };
  return {
    enterprise: { id: 'e1', name: '测试企业', industry: '测试', profile: {} },
    schema: { ontologyId: 't', version: '1', name: 't', layers, nodeTypes, relationTypes: [], maturityModels: [], rules: [] },
    graph: { nodes, edges, engagements: [] },
    issues: [],
    schemaInfo: { ontologyId: 't', version: '1', name: 't' },
    views,
  } as unknown as Payload;
}

const nodes = [
  node('d1', 'driver', 'e1'),
  node('a1', 'assessment', 'e1'),
  node('g1', 'goal', 'e1'),
  node('c1', 'capability', 'e1', { model: 'm', dimension: 'x', current: 2, target: 4 }),
  node('c2', 'capability', 'e1', { model: 'm', dimension: 'y', current: 3 }),
  node('cr', 'capability', null),
  node('da1', 'data', 'e1'),
  node('n1', 'initiative', 'e1'),
  node('p1', 'project', 'e1'),
  node('de1', 'deliverable', 'e1'),
  node('de2', 'deliverable', null),
  node('i1', 'indicator', 'e1'),
];
const edges = [
  edge('g1', 'c1', 'requires'),
  edge('g1', 'cr', 'requires'),
  edge('p1', 'da1', 'builds'),
  edge('p1', 'c1', 'strengthens'),
  edge('a1', 'n1', 'affects'),
  edge('a1', 'da1', 'affects'),
  edge('de1', 'p1', 'specifies'),
  edge('de2', 'c1', 'specifies'),
  edge('i1', 'c1', 'measures'),
];

describe('blueprint（战略蓝图聚合）', () => {
  const b = blueprint(payload(nodes, edges));

  it('图层按「动因 → 业务 → IT → 变革 → 度量 → 咨询」排列（与本体模型一致）；每层对象数分本企业 / 参考库', () => {
    expect(b.layers.map((l) => [l.key, l.index])).toEqual([
      ['driver', 1],
      ['business', 2],
      ['solution', 3],
      ['change', 4],
      ['measurement', 5],
      ['consulting', 6],
    ]);
    expect(b.layers[4]).toMatchObject({ name: '度量层', count: 1, ref: 0 });
    const business = b.layers[1];
    expect(business.description).toBe('做什么');
    expect(business.types.map((t) => [t.key, t.count, t.ref])).toEqual([
      ['capability', 2, 1],
      ['business_object', 0, 0],
    ]);
    expect(business.count).toBe(2);
    expect(business.ref).toBe(1);
    expect(b.own).toBe(10);
    expect(b.total).toBe(12);
  });

  it('能力成熟度只汇总有评估的对象：现状 / 目标均值，目标缺省取现状；对象点按现状等级着色', () => {
    const cap = b.layers[1].types[0];
    expect(cap.maturity).toEqual({ assessed: 2, current: 2.5, target: 3.5 });
    expect(cap.heat).toEqual(['#fb923c', '#eab308']);
    expect(b.layers[0].types[0].maturity).toBeUndefined();
    expect(b.layers[0].types[0].heat).toBeUndefined();
  });

  it('图层说明取描述中冒号前的一句话问题', () => {
    expect(b.layers[1].question).toBe('做什么');
    expect(b.layers[2].question).toBe('靠什么实现');
  });

  it('转型主线各环节计数：能力附已评估数，交付物附已出文件数（不超过交付物总数）', () => {
    expect(b.spine.map((s) => [s.label, s.count, s.ref])).toEqual([
      ['驱动力', 1, 0],
      ['评估', 1, 0],
      ['战略目标', 1, 0],
      ['业务能力', 2, 1],
      ['数字底座', 1, 0],
      ['举措', 1, 0],
      ['项目', 1, 0],
      ['交付物', 1, 1],
    ]);
    expect(b.spine.find((s) => s.key === 'capability')!.sub).toBe('2 个已评估');
    expect(b.spine.find((s) => s.key === 'deliverable')!.sub).toBe('1 个已出文件');
  });

  it('层间联系只统计两端分别落在起点层 / 终点层的关系，数量为 0 的联系不出现', () => {
    expect(b.links.map((l) => [l.key, l.count])).toEqual([
      ['requires', 2],
      ['builds', 1],
      ['strengthens', 1],
      ['affects', 1],
      ['specifies', 1],
    ]);
  });

  it('「度量」关系数：指标度量各层对象的关系', () => {
    expect(b.measures).toBe(1);
  });
});

describe('heatColor（能力现状等级 → 热度色）', () => {
  it('按向下取整的等级取色（2.9 分仍是 L2），超出范围钳到 L1 / L5', () => {
    expect(heatColor(2.9)).toBe('#fb923c');
    expect(heatColor(3)).toBe('#eab308');
    expect(heatColor(0)).toBe('#f43f5e');
    expect(heatColor(9)).toBe('#10b981');
  });
});

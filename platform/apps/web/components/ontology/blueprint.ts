// 战略蓝图（企业转型总览页顶部）的聚合：把企业图谱按本体图层折成一张蓝图——每层有哪些对象、各有多少（本企业 / 参考库模板）、
// 转型主线各环节的数量、层与层之间沿主线发生的联系数。纯函数，便于单测；渲染见 BlueprintScene
import { TYPE_COLOR, type Node, type Payload } from './types';

/** 蓝图图层自上而下：为什么转 → 做什么 → 靠什么实现 → 怎么落地 → 怎么交付；度量层不占图层，作为贯穿各层的纵向轴线 */
export const LAYER_ORDER: { key: string; accent: string }[] = [
  { key: 'driver', accent: '#a78bfa' },
  { key: 'business', accent: '#22d3ee' },
  { key: 'solution', accent: '#60a5fa' },
  { key: 'change', accent: '#34d399' },
  { key: 'consulting', accent: '#fbbf24' },
];
export const AXIS_LAYER = 'measurement';

/** 能力现状等级 L1–L5 的热度色（红 → 绿）；等级向下取整，与成熟度等级名的算法一致 */
export const CAPABILITY_HEAT = ['#f43f5e', '#fb923c', '#eab308', '#22c55e', '#10b981'];
export const heatColor = (level: number) => CAPABILITY_HEAT[Math.max(0, Math.min(CAPABILITY_HEAT.length - 1, Math.floor(level) - 1))];

export interface BlueprintType {
  key: string;
  name: string;
  color: string;
  /** 本企业的对象数 */
  count: number;
  /** 参考库（模板）的对象数 */
  ref: number;
  /** 参与成熟度评估的对象数与现状 / 目标均值 */
  maturity?: { assessed: number; current: number; target: number };
  /** 本企业每个对象的点色（有能力评估的按现状等级着色，其余用类型色），用于蓝图上的对象点 */
  heat?: string[];
}
export interface BlueprintLayer {
  key: string;
  name: string;
  description: string;
  /** 层说明「为什么转」这类的一句话问题（描述中冒号前的部分） */
  question: string;
  /** 在蓝图中的序号（1 起） */
  index: number;
  accent: string;
  types: BlueprintType[];
  count: number;
  ref: number;
}
export interface SpineStep {
  key: string;
  label: string;
  count: number;
  ref: number;
  sub?: string;
}
/** 层间联系：起点层与终点层之间的主线关系数；x / y 为光束在图层上的落点（百分比） */
export interface BlueprintLink {
  key: string;
  label: string;
  from: string;
  to: string;
  count: number;
  x: number;
  y: number;
}
export interface Blueprint {
  layers: BlueprintLayer[];
  /** 度量层：指标数量与「度量」关系数 */
  axis: { key: string; name: string; count: number; ref: number; measures: number } | null;
  spine: SpineStep[];
  links: BlueprintLink[];
  /** 本企业对象数 / 图谱对象总数（含参考库） */
  own: number;
  total: number;
}

interface LinkDef {
  key: string;
  label: string;
  types: string[];
  from: string;
  to: string;
  x: number;
  y: number;
}
/** 层间联系定义：关系类型 + 起点层 / 终点层（关系的两端分别落在这两层才计数） */
const LINKS: LinkDef[] = [
  { key: 'requires', label: '目标要求能力', types: ['requires'], from: 'driver', to: 'business', x: 22, y: 36 },
  { key: 'materialize', label: '对象物化为数据', types: ['materialized_as', 'uses_data'], from: 'business', to: 'solution', x: 40, y: 60 },
  { key: 'builds', label: '项目建设数字底座', types: ['builds'], from: 'change', to: 'solution', x: 58, y: 44 },
  { key: 'strengthens', label: '项目强化能力与治理', types: ['builds', 'strengthens'], from: 'change', to: 'business', x: 72, y: 64 },
  { key: 'affects', label: '评估驱动举措', types: ['affects'], from: 'driver', to: 'change', x: 88, y: 40 },
  { key: 'specifies', label: '交付物定义对象', types: ['specifies', 'delivers'], from: 'consulting', to: 'change', x: 34, y: 78 },
  { key: 'addresses', label: '咨询回应动因与评估', types: ['addresses'], from: 'consulting', to: 'driver', x: 10, y: 66 },
];

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 0);

export function blueprint(payload: Payload): Blueprint {
  const { nodes, edges } = payload.graph;
  const enterpriseId = payload.enterprise.id;
  const isOwn = (n: Node) => n.enterpriseId === enterpriseId;
  /** 满足条件的对象数：本企业 / 参考库 */
  const tally = (pred: (n: Node) => boolean) => {
    let count = 0;
    let ref = 0;
    for (const n of nodes) if (pred(n)) {
      if (isOwn(n)) count++;
      else ref++;
    }
    return { count, ref };
  };
  const ofType = (keys: string[]) => tally((n) => keys.includes(n.type));

  const inOrder = new Set(LAYER_ORDER.map((l) => l.key));
  const order = [
    ...LAYER_ORDER,
    ...payload.schema.layers.filter((l) => !inOrder.has(l.key) && l.key !== AXIS_LAYER).map((l) => ({ key: l.key, accent: '#94a3b8' })),
  ];
  const layers: BlueprintLayer[] = order
    .filter((o) => payload.schema.layers.some((l) => l.key === o.key))
    .map((o, index) => {
      const def = payload.schema.layers.find((l) => l.key === o.key)!;
      const types = payload.schema.nodeTypes
        .filter((t) => t.layer === o.key)
        .map((t) => {
          const ns = nodes.filter((n) => n.type === t.key);
          const own = ns.filter(isOwn);
          const assessed = own.flatMap((n) => (n.maturity ? [n.maturity] : []));
          const color = TYPE_COLOR[t.key]?.stroke ?? '#94a3b8';
          return {
            key: t.key,
            name: t.name,
            color,
            count: own.length,
            ref: ns.length - own.length,
            maturity: assessed.length ? { assessed: assessed.length, current: mean(assessed.map((m) => m.current)), target: mean(assessed.map((m) => m.target ?? m.current)) } : undefined,
            heat: assessed.length ? own.map((n) => (n.maturity ? heatColor(n.maturity.current) : color)) : undefined,
          };
        });
      return {
        key: o.key,
        name: def.name,
        description: def.description ?? '',
        question: def.description?.split('：')[0] ?? '',
        index: index + 1,
        accent: o.accent,
        types,
        count: types.reduce((s, t) => s + t.count, 0),
        ref: types.reduce((s, t) => s + t.ref, 0),
      };
    });

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const layerOfType = new Map(payload.schema.nodeTypes.map((t) => [t.key, t.layer]));
  const links = LINKS.map((d) => ({
    key: d.key,
    label: d.label,
    from: d.from,
    to: d.to,
    x: d.x,
    y: d.y,
    count: edges.filter((e) => {
      if (!d.types.includes(e.type)) return false;
      const from = nodeById.get(e.fromId);
      const to = nodeById.get(e.toId);
      return from !== undefined && to !== undefined && layerOfType.get(from.type) === d.from && layerOfType.get(to.type) === d.to;
    }).length,
  })).filter((l) => l.count > 0);

  const axisDef = payload.schema.layers.find((l) => l.key === AXIS_LAYER);
  const indicators = ofType(['indicator']);
  const axis = axisDef
    ? { key: axisDef.key, name: axisDef.name, count: indicators.count, ref: indicators.ref, measures: edges.filter((e) => e.type === 'measures' || e.type === 'measured_by').length }
    : null;

  const assessed = nodes.filter((n) => n.type === 'capability' && isOwn(n) && n.maturity).length;
  const deliverables = ofType(['deliverable']);
  const step = (key: string, label: string, keys: string[]): SpineStep => {
    const t = ofType(keys);
    return { key, label, count: t.count, ref: t.ref };
  };
  const spine: SpineStep[] = [
    step('driver', '驱动力', ['driver']),
    step('assessment', '评估', ['assessment']),
    step('goal', '战略目标', ['goal']),
    { ...step('capability', '业务能力', ['capability']), sub: `${assessed} 个已评估` },
    step('foundation', '数字底座', ['data', 'application', 'technology']),
    step('initiative', '举措', ['initiative']),
    step('project', '项目', ['project']),
    { ...step('deliverable', '交付物', ['deliverable']), sub: `${Math.min(payload.views.value.summary.delivered, deliverables.count)} 个已出文件` },
  ];

  return { layers, axis, spine, links, own: nodes.filter(isOwn).length, total: nodes.length };
}

'use client';

import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { NodeTypeDef, OntologySchema, RelationTypeDef } from '@digintel/core';
import { cx } from '@/lib/cx';
import { cardinalityText, propertyText, relationPairs, typeName, wrapText } from './modelText';

// 本体模型图：六个层是横向泳道（层的关系写在泳道左侧），二十四类对象是节点，关系是连线；
// 相邻泳道之间的左侧空白标注「上层如何落到下层」的层间流向，主线连线上的流动短划标示转型走向（自上而下阅读）；
// 层内对象沿用模式的因果 / 流向顺序（先因后果、先上游后下游、先整体后部分），不做自动重排；
// 实线 = 转型主线（纵向转型逻辑 + 横向业务主流程），虚线 = 治理 / 依赖 / 支撑关系；
// 悬停高亮并显示摘要，点击后在右侧面板固定详情，未选中时图占满整行
type TypeEdge = { id: string; rel: RelationTypeDef; from: string; to: string };
type Active = { kind: 'node'; key: string } | { kind: 'edge'; id: string } | { kind: 'relation'; key: string } | null;
type Selection = Extract<Active, { kind: 'node' | 'relation' }> | null;
interface Point {
  x: number;
  y: number;
}

// 关系按语义分族，连线颜色与图例据此区分
const REL_FAMILY: Record<string, string> = {
  concerns: 'motive', triggers: 'motive', based_on: 'motive', identifies_gap: 'motive', intends: 'motive', requires: 'motive', affects: 'motive',
  supports: 'realize', includes_capability: 'realize', uses_capability: 'realize', uses_object: 'realize', responsible_for: 'realize',
  realized_by: 'realize', materialized_as: 'realize', uses_data: 'realize', supports_process: 'realize', deployed_on: 'realize',
  constrains: 'govern', satisfies: 'govern', mitigates: 'govern', depends_on: 'govern',
  decomposes: 'change', builds: 'change', strengthens: 'change', contributes_to: 'change', delivers: 'change', guides: 'change',
  addresses: 'change', applies: 'change', produces: 'change', proposes: 'change', implemented_by: 'change', outputs: 'change', specifies: 'change',
  measured_by: 'measure', measures: 'measure',
};
const FAMILY_META: [string, string, string][] = [
  ['motive', '动因与依据', '#2563eb'],
  ['realize', '实现与使用', '#059669'],
  ['govern', '治理与依赖', '#7c3aed'],
  ['change', '变革与交付', '#d97706'],
  ['measure', '度量', '#e11d48'],
];
const OTHER_COLOR = '#64748b';
const LAYER_STYLE: Record<string, { fill: string; stroke: string }> = {
  driver: { fill: '#f0f9ff', stroke: '#0284c7' },
  business: { fill: '#ecfdf5', stroke: '#059669' },
  solution: { fill: '#eef2ff', stroke: '#4f46e5' },
  change: { fill: '#fffbeb', stroke: '#d97706' },
  measurement: { fill: '#fff1f2', stroke: '#e11d48' },
  consulting: { fill: '#f8fafc', stroke: '#64748b' },
};

const W = 1200;
const GUTTER = 188;
const PAD_X = 28;
const NODE_W = 124;
const NODE_H = 48;
const PAD_TOP = 18;
const PAD_BOTTOM = 34;
const GAP = 46;
/** 泳道左侧层说明的换行宽度（汉字数） */
const GUTTER_WRAP = 14;
/** 层间流向：相邻两层之间（上层>下层）的落地逻辑，写在泳道左侧的层间空白处 */
const LAYER_FLOW: Record<string, string> = {
  'driver>business': '目标要求能力 · 评估指出差距',
  'business>solution': '业务对象物化为数据资产 · 流程使用数据',
  'solution>change': '项目建设数据资产 / 应用系统 / 技术组件并强化能力',
  'change>measurement': '举措与项目贡献成效 · 指标度量成效与能力',
  'measurement>consulting': '咨询项目回应动因与目标 · 交付物定义企业对象',
};
/** 层间流向标注的换行宽度（汉字数） */
const FLOW_WRAP = 13;

function familyOf(relKey: string): string {
  return REL_FAMILY[relKey] ?? 'other';
}

interface Geometry {
  nodes: Record<string, { type: NodeTypeDef; x: number; y: number }>;
  bands: { key: string; name: string; description: string[]; y: number; h: number }[];
  edges: (TypeEdge & { path: string; label: Point })[];
  height: number;
}

function buildGeometry(schema: OntologySchema, edges: TypeEdge[]): Geometry {
  const typeOf = new Map(schema.nodeTypes.map((t) => [t.key, t]));
  const layerOf = new Map(schema.nodeTypes.map((t) => [t.key, t.layer]));
  const byLayer = schema.layers.map((layer) => ({
    layer,
    description: wrapText(layer.description ?? '', GUTTER_WRAP),
    types: schema.nodeTypes.filter((t) => t.layer === layer.key).map((t) => t.key),
  }));

  const contentX = GUTTER + PAD_X;
  const contentW = W - GUTTER - PAD_X * 2;
  const nodes: Geometry['nodes'] = {};
  const bands: Geometry['bands'] = [];
  let y = 0;
  for (const b of byLayer) {
    const h = Math.max(PAD_TOP + NODE_H + PAD_BOTTOM, 52 + b.description.length * 12 + 10);
    const slot = contentW / b.types.length;
    b.types.forEach((k, i) => {
      nodes[k] = { type: typeOf.get(k)!, x: contentX + slot * (i + 0.5) - NODE_W / 2, y: y + PAD_TOP };
    });
    bands.push({ key: b.layer.key, name: b.layer.name, description: b.description, y, h });
    y += h + GAP;
  }

  // 锚点：跨层连线从上层节点底部出发到下层节点顶部；同层连线都走底部；同一侧多条线按对端位置错开
  const sideOf = (e: TypeEdge, end: 'from' | 'to'): 'top' | 'bottom' => {
    if (layerOf.get(e.from) === layerOf.get(e.to)) return 'bottom';
    const fromAbove = nodes[e.from].y < nodes[e.to].y;
    return (end === 'from') === fromAbove ? 'bottom' : 'top';
  };
  const attach: Record<string, { top: TypeEdge[]; bottom: TypeEdge[] }> = {};
  for (const e of edges) {
    for (const end of ['from', 'to'] as const) {
      (attach[e[end]] ??= { top: [], bottom: [] })[sideOf(e, end)].push(e);
    }
  }
  const offsets: Record<string, number> = {};
  for (const [k, a] of Object.entries(attach)) {
    for (const side of ['top', 'bottom'] as const) {
      const list = a[side];
      const other = (e: TypeEdge) => nodes[e.from === k ? e.to : e.from].x;
      list.sort((p, q) => other(p) - other(q));
      const step = Math.min(16, 72 / list.length);
      list.forEach((e, i) => (offsets[`${e.id}|${e.from === k ? 'from' : 'to'}`] = (i - (list.length - 1) / 2) * step));
    }
  }

  const cx = (k: string, e: TypeEdge, end: 'from' | 'to') => nodes[k].x + NODE_W / 2 + (offsets[`${e.id}|${end}`] ?? 0);
  const geoEdges = edges.map((e): Geometry['edges'][number] => {
    const x1 = cx(e.from, e, 'from');
    const x2 = cx(e.to, e, 'to');
    const y1 = nodes[e.from].y + (sideOf(e, 'from') === 'bottom' ? NODE_H : 0);
    const y2 = nodes[e.to].y + (sideOf(e, 'to') === 'bottom' ? NODE_H : 0);
    if (e.from === e.to) {
      return { ...e, path: `M ${x1 - 16} ${y1} C ${x1 - 46} ${y1 + 30}, ${x1 + 46} ${y1 + 30}, ${x1 + 16} ${y1}`, label: { x: x1, y: y1 + 36 } };
    }
    if (layerOf.get(e.from) === layerOf.get(e.to)) {
      const bulge = 18 + (e.id.length % 3) * 7;
      return {
        ...e,
        path: `M ${x1} ${y1} C ${x1} ${y1 + bulge}, ${x2} ${y2 + bulge}, ${x2} ${y2}`,
        label: { x: (x1 + x2) / 2, y: (y1 + y2) / 2 + bulge * 0.75 + 10 },
      };
    }
    const ym = (y1 + y2) / 2;
    return { ...e, path: `M ${x1} ${y1} C ${x1} ${ym}, ${x2} ${ym}, ${x2} ${y2}`, label: { x: (x1 + x2) / 2, y: ym } };
  });
  return { nodes, bands, edges: geoEdges, height: y - GAP };
}

export function OntologyModelDiagram({ schema }: { schema: OntologySchema }) {
  const [hover, setHover] = useState<Active>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [mouse, setMouse] = useState<Point & { w: number }>({ x: 0, y: 0, w: 0 });

  const edges = useMemo<TypeEdge[]>(
    () =>
      schema.relationTypes.flatMap((rel) =>
        relationPairs(rel).map((p) => ({ id: `${rel.key}:${p.from}>${p.to}`, rel, from: p.from, to: p.to })),
      ),
    [schema],
  );
  const geo = useMemo(() => buildGeometry(schema, edges), [schema, edges]);

  const active = hover ?? selection;
  const nodeKeys = new Set<string>();
  const edgeIds = new Set<string>();
  if (active?.kind === 'node') {
    nodeKeys.add(active.key);
    for (const e of geo.edges) {
      if (e.from === active.key || e.to === active.key) {
        edgeIds.add(e.id);
        nodeKeys.add(e.from);
        nodeKeys.add(e.to);
      }
    }
  } else if (active?.kind === 'edge') {
    const e = geo.edges.find((x) => x.id === active.id);
    if (e) {
      edgeIds.add(e.id);
      nodeKeys.add(e.from);
      nodeKeys.add(e.to);
    }
  } else if (active?.kind === 'relation') {
    for (const e of geo.edges) {
      if (e.rel.key === active.key) {
        edgeIds.add(e.id);
        nodeKeys.add(e.from);
        nodeKeys.add(e.to);
      }
    }
  }

  const flip = mouse.x > mouse.w - 300;
  const hoveredEdge = hover?.kind === 'edge' ? geo.edges.find((e) => e.id === hover.id) : undefined;

  return (
    <div className={cx('grid gap-4', selection && 'lg:grid-cols-[minmax(0,1fr)_340px]')}>
      <div
        className="relative overflow-hidden rounded-xl border border-slate-200 bg-white"
        onMouseMove={(ev) => {
          const r = ev.currentTarget.getBoundingClientRect();
          setMouse({ x: ev.clientX - r.left, y: ev.clientY - r.top, w: r.width });
        }}
        onMouseLeave={() => setHover(null)}
      >
        <div className="overflow-x-auto">
          <svg viewBox={`0 0 ${W} ${geo.height}`} className="block h-auto w-full min-w-[1080px] select-none" role="img" aria-label="本体模型图">
            <defs>
              {[...FAMILY_META.map(([k, , c]) => [k, c] as [string, string]), ['other', OTHER_COLOR] as [string, string]].map(([k, c]) => (
                <marker key={k} id={`oma-arrow-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto" markerUnits="userSpaceOnUse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill={c} />
                </marker>
              ))}
            </defs>

            {geo.bands.map((b) => {
              const style = LAYER_STYLE[b.key] ?? { fill: '#f8fafc', stroke: OTHER_COLOR };
              return (
                <g key={b.key}>
                  <rect x={0} y={b.y} width={W} height={b.h} fill={style.fill} />
                  <rect x={0} y={b.y} width={4} height={b.h} fill={style.stroke} />
                  <text x={16} y={b.y + 22} fontSize={13} fontWeight={600} fill="#0f172a">
                    {b.name}
                  </text>
                  <text x={16} y={b.y + 36} fontSize={10} fill="#64748b" fontFamily="ui-monospace, monospace">
                    {b.key}
                  </text>
                  {b.description.map((line, i) => (
                    <text key={i} x={16} y={b.y + 52 + i * 12} fontSize={10} fill="#64748b">
                      {line}
                    </text>
                  ))}
                </g>
              );
            })}

            {/* 层间流向：上层 → 下层的落地逻辑，写在左侧层间空白（箭头自上而下，短划流动） */}
            {geo.bands.slice(0, -1).map((b, i) => {
              const next = geo.bands[i + 1];
              const label = LAYER_FLOW[`${b.key}>${next.key}`];
              if (!label) return null;
              const style = LAYER_STYLE[b.key] ?? { fill: '#f8fafc', stroke: OTHER_COLOR };
              const y0 = b.y + b.h;
              const lines = wrapText(label, FLOW_WRAP);
              return (
                <g key={`flow-${b.key}`} pointerEvents="none" data-flow={`${b.key}>${next.key}`}>
                  <line x1={22} y1={y0 + 3} x2={22} y2={y0 + GAP - 8} stroke={style.stroke} strokeWidth={1.6} className="flow-dash" />
                  <path d={`M ${17} ${y0 + GAP - 9} L ${27} ${y0 + GAP - 9} L ${22} ${y0 + GAP - 2} z`} fill={style.stroke} />
                  {lines.map((line, j) => (
                    <text key={j} x={34} y={y0 + GAP / 2 - (lines.length - 1) * 6 + 4 + j * 12} fontSize={10} fill="#475569">
                      {line}
                    </text>
                  ))}
                </g>
              );
            })}

            {geo.edges.map((e) => {
              const color = (FAMILY_META.find(([k]) => k === familyOf(e.rel.key))?.[2] ?? OTHER_COLOR);
              const spine = e.rel.spine === true;
              const on = edgeIds.has(e.id);
              const dim = active !== null && !on;
              return (
                <g key={e.id}
                  onMouseEnter={() => setHover({ kind: 'edge', id: e.id })}
                  onMouseLeave={() => setHover(null)}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setSelection({ kind: 'relation', key: e.rel.key });
                  }}
                  className="cursor-pointer">
                  <path d={e.path} fill="none" stroke="transparent" strokeWidth={12} />
                  <path
                    d={e.path}
                    fill="none"
                    stroke={color}
                    strokeWidth={on ? 2.6 : spine ? 1.9 : 1.1}
                    strokeDasharray={spine ? undefined : '5 4'}
                    opacity={dim ? 0.06 : on ? 1 : spine ? 0.9 : 0.4}
                    markerEnd={`url(#oma-arrow-${familyOf(e.rel.key)})`}
                  />
                  {/* 主线流向：白色短划沿路径（起点 → 终点）流动 */}
                  {spine && !dim ? (
                    <path d={e.path} fill="none" stroke="#fff" strokeOpacity={0.85} strokeWidth={1} className="flow-dash" pointerEvents="none" />
                  ) : null}
                  {on ? (
                    <text x={e.label.x} y={e.label.y} textAnchor="middle" fontSize={10.5} fontWeight={600} fill={color} stroke="#fff" strokeWidth={3} style={{ paintOrder: 'stroke' }}>
                      {e.rel.name}
                    </text>
                  ) : null}
                </g>
              );
            })}

            {Object.entries(geo.nodes).map(([key, n]) => {
              const style = LAYER_STYLE[n.type.layer] ?? { fill: '#f8fafc', stroke: OTHER_COLOR };
              const on = nodeKeys.has(key);
              const dim = active !== null && !on;
              const selected = selection?.kind === 'node' && selection.key === key;
              return (
                <g
                  key={key}
                  transform={`translate(${n.x} ${n.y})`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${n.type.name} ${n.type.key}`}
                  className="cursor-pointer outline-none"
                  onMouseEnter={() => setHover({ kind: 'node', key })}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => setSelection({ kind: 'node', key })}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault();
                      setSelection({ kind: 'node', key });
                    }
                  }}
                >
                  <rect width={NODE_W} height={NODE_H} rx={8} fill="#fff" stroke={style.stroke} strokeWidth={selected ? 2.5 : 1.3} opacity={dim ? 0.35 : 1} />
                  {selected ? <rect x={-4} y={-4} width={NODE_W + 8} height={NODE_H + 8} rx={11} fill="none" stroke={style.stroke} strokeWidth={1} opacity={0.5} /> : null}
                  <text x={NODE_W / 2} y={21} textAnchor="middle" fontSize={12.5} fontWeight={600} fill="#0f172a" opacity={dim ? 0.35 : 1}>
                    {n.type.name}
                  </text>
                  <text x={NODE_W / 2} y={37} textAnchor="middle" fontSize={9.5} fill="#64748b" fontFamily="ui-monospace, monospace" opacity={dim ? 0.35 : 1}>
                    {n.type.key}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* 一行图例：线型 = 主线 / 支线，流动短划 = 主线走向，颜色 = 关系族 */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-5 rounded bg-slate-600" />
            转型主线（纵向转型逻辑 + 业务主流程 + 咨询交付链）
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="22" height="6" aria-hidden="true" className="overflow-visible">
              <line x1="0" y1="3" x2="22" y2="3" stroke="#475569" strokeWidth="2" />
              <line x1="0" y1="3" x2="22" y2="3" stroke="#fff" strokeWidth="1" className="flow-dash" />
            </svg>
            流动短划 = 主线走向（上层 → 下层）
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-5 border-t border-dashed border-slate-500" />
            治理 / 依赖 / 支撑关系
          </span>
          <span className="h-3 w-px bg-slate-200" />
          {FAMILY_META.map(([k, label, color]) => (
            <span key={k} className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-sm" style={{ background: color }} />
              {label}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-sm" style={{ background: OTHER_COLOR }} />
            其他
          </span>
          <span className="ml-auto text-slate-400">悬停看摘要 · 点击固定详情</span>
        </div>

        {hover?.kind === 'node' ? (
          <div
            className="pointer-events-none absolute z-10 w-64 rounded-lg border border-slate-200 bg-white/95 p-3 text-xs shadow-lg backdrop-blur"
            style={flip ? { left: mouse.x - 12, top: mouse.y + 14, transform: 'translateX(-100%)' } : { left: mouse.x + 14, top: mouse.y + 14 }}
          >
            {(() => {
              const t = geo.nodes[hover.key]?.type;
              if (!t) return null;
              const out = geo.edges.filter((e) => e.from === hover.key).length;
              const inc = geo.edges.filter((e) => e.to === hover.key).length;
              return (
                <>
                  <div className="flex items-baseline gap-2">
                    <span className="text-sm font-semibold text-slate-900">{t.name}</span>
                    <code className="text-slate-400">{t.key}</code>
                  </div>
                  <div className="mt-0.5 text-slate-500">{schema.layers.find((l) => l.key === t.layer)?.name} · {t.archimateRef}</div>
                  {t.description ? <p className="mt-1 text-slate-700">{t.description}</p> : null}
                  <div className="mt-2 text-slate-500">
                    关系：入 {inc} · 出 {out}，点击查看属性与详情
                  </div>
                </>
              );
            })()}
          </div>
        ) : null}

        {hover?.kind === 'edge' && hoveredEdge ? (
          <div
            className="pointer-events-none absolute z-10 w-64 rounded-lg border border-slate-200 bg-white/95 p-3 text-xs shadow-lg backdrop-blur"
            style={flip ? { left: mouse.x - 12, top: mouse.y + 14, transform: 'translateX(-100%)' } : { left: mouse.x + 14, top: mouse.y + 14 }}
          >
            <div className="text-sm font-semibold text-slate-900">
              {hoveredEdge.rel.name}
              <code className="ml-2 text-xs font-normal text-slate-400">{hoveredEdge.rel.key}</code>
            </div>
            <div className="mt-1 text-slate-700">
              {typeName(schema, hoveredEdge.from)} → {typeName(schema, hoveredEdge.to)}
            </div>
            {hoveredEdge.rel.inverseName ? <div className="text-slate-500">反向读法：{hoveredEdge.rel.inverseName}</div> : null}
            {hoveredEdge.rel.cardinality?.length ? <div className="mt-1 text-slate-500">{hoveredEdge.rel.cardinality.map(cardinalityText).join('；')}</div> : null}
            {hoveredEdge.rel.description ? <p className="mt-1 text-slate-600">{hoveredEdge.rel.description}</p> : null}
          </div>
        ) : null}
      </div>

      {selection ? (
        <aside className="card p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
          <div className="mb-2 flex justify-end">
            <button type="button" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="关闭详情" onClick={() => setSelection(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
          {selection.kind === 'node' ? <NodeDetail schema={schema} typeKey={selection.key} onPickRelation={(key) => setSelection({ kind: 'relation', key })} /> : null}
          {selection.kind === 'relation' ? <RelationDetail schema={schema} relKey={selection.key} onPickType={(key) => setSelection({ kind: 'node', key })} /> : null}
        </aside>
      ) : null}
    </div>
  );
}

function NodeDetail({ schema, typeKey, onPickRelation }: { schema: OntologySchema; typeKey: string; onPickRelation: (key: string) => void }) {
  const t = schema.nodeTypes.find((x) => x.key === typeKey);
  if (!t) return null;
  const outgoing = schema.relationTypes.filter((r) => relationPairs(r).some((p) => p.from === typeKey));
  const incoming = schema.relationTypes.filter((r) => relationPairs(r).some((p) => p.to === typeKey));
  return (
    <div className="space-y-3 text-xs">
      <div>
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-base font-semibold text-slate-900">{t.name}</h2>
          <code className="text-slate-400">{t.key}</code>
          <span className="badge bg-slate-100 text-slate-600">{t.archimateRef}</span>
        </div>
        <div className="mt-0.5 text-slate-500">{schema.layers.find((l) => l.key === t.layer)?.name}</div>
      </div>
      {t.description ? <p className="text-sm text-slate-700">{t.description}</p> : null}
      {t.identification ? (
        <p className="text-slate-600">
          <span className="font-medium text-slate-700">识别要点：</span>
          {t.identification}
        </p>
      ) : null}
      {t.boundary ? (
        <p className="text-slate-600">
          <span className="font-medium text-slate-700">边界：</span>
          {t.boundary}
        </p>
      ) : null}
      {t.example ? (
        <p className="text-slate-600">
          <span className="font-medium text-slate-700">示例：</span>
          {t.example}
        </p>
      ) : null}
      <div>
        <div className="mb-1 font-medium text-slate-700">属性</div>
        <ul className="space-y-0.5 text-slate-600">
          {t.properties.map((p) => (
            <li key={p.name}>
              <span className="text-slate-800">
                {p.label}
                {p.required ? '*' : ''}
              </span>
              <code className="ml-1 text-[11px] text-slate-400">{p.name}</code>
              <span className="mx-1 text-slate-400">：</span>
              {p.multiple ? '多值 ' : ''}
              {propertyText(schema, p)}
              {p.description ? <span className="text-slate-400">（{p.description}）</span> : null}
            </li>
          ))}
        </ul>
      </div>
      {t.references?.length ? (
        <div className="flex flex-wrap gap-1">
          {t.references.map((r) => (
            <span key={r} className="badge bg-blue-50 text-blue-700">
              {r}
            </span>
          ))}
        </div>
      ) : null}
      <div className="border-t border-slate-100 pt-2">
        <div className="mb-1 font-medium text-slate-700">作为起点</div>
        <ul className="space-y-0.5">
          {outgoing.map((r) => (
            <li key={r.key}>
              <button type="button" className="text-left text-blue-700 hover:underline" onClick={() => onPickRelation(r.key)}>
                {r.name}
              </button>
              <span className="text-slate-500"> → {relationPairs(r).filter((p) => p.from === typeKey).map((p) => typeName(schema, p.to)).join('、')}</span>
            </li>
          ))}
          {outgoing.length === 0 ? <li className="text-slate-400">无</li> : null}
        </ul>
      </div>
      <div className="border-t border-slate-100 pt-2">
        <div className="mb-1 font-medium text-slate-700">作为终点</div>
        <ul className="space-y-0.5">
          {incoming.map((r) => (
            <li key={r.key}>
              <span className="text-slate-500">{relationPairs(r).filter((p) => p.to === typeKey).map((p) => typeName(schema, p.from)).join('、')} → </span>
              <button type="button" className="text-left text-blue-700 hover:underline" onClick={() => onPickRelation(r.key)}>
                {r.name}
              </button>
            </li>
          ))}
          {incoming.length === 0 ? <li className="text-slate-400">无</li> : null}
        </ul>
      </div>
    </div>
  );
}

function RelationDetail({ schema, relKey, onPickType }: { schema: OntologySchema; relKey: string; onPickType: (key: string) => void }) {
  const r = schema.relationTypes.find((x) => x.key === relKey);
  if (!r) return null;
  return (
    <div className="space-y-3 text-xs">
      <div>
        <h2 className="text-base font-semibold text-slate-900">{r.name}</h2>
        <code className="text-slate-400">{r.key}</code>
        <span className={cx('badge', r.spine ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600')}>{r.spine ? '转型主线' : '支线'}</span>
        {r.inverseName ? <div className="mt-0.5 text-slate-500">反向读法：{r.inverseName}</div> : null}
      </div>
      {r.description ? <p className="text-sm text-slate-700">{r.description}</p> : null}
      <div>
        <div className="mb-1 font-medium text-slate-700">允许的类型组合</div>
        <ul className="space-y-0.5">
          {relationPairs(r).map((p) => (
            <li key={`${p.from}>${p.to}`} className="flex flex-wrap items-baseline gap-1">
              <button type="button" className="text-blue-700 hover:underline" onClick={() => onPickType(p.from)}>
                {typeName(schema, p.from)}
              </button>
              <span className="text-slate-400">→</span>
              <button type="button" className="text-blue-700 hover:underline" onClick={() => onPickType(p.to)}>
                {typeName(schema, p.to)}
              </button>
            </li>
          ))}
        </ul>
      </div>
      {r.cardinality?.length ? (
        <div>
          <div className="mb-1 font-medium text-slate-700">基数</div>
          <ul className="space-y-0.5 text-slate-600">
            {r.cardinality.map((c, i) => (
              <li key={i}>{cardinalityText(c)}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

'use client';

// 企业图谱画布：自上而下分层（行 = 本体层，与本体模型图同序），行内按对象类型分块、从左到右按模式的因果 / 流向顺序排列，
// 节点多的类型块按列优先堆叠并在超出宽度时换行，保证节点可读而不是缩成一团；
// 连线：实线 = 转型主线（白色流动短划沿路径标示走向），虚线 = 治理 / 依赖 / 支撑支线，向上回指的边一律虚线；点击节点聚焦一跳邻域（其余变淡）；
// SVG 视口支持以鼠标为中心缩放与拖拽平移；左侧按类型过滤、按范围（企业 / 参考）切换、聚焦选中节点的两跳邻域
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { TYPE_COLOR, TYPE_STYLE, shortId, type Node, type Payload } from './types';

const NODE_W = 168;
const NODE_H = 46;
const GAP_X = 24;
const GAP_Y = 10;
/** 行头：层名 + 数量 + 一句话说明 */
const HEAD_H = 30;
/** 类型块上方小标题行高 */
const GROUP_H = 18;
const PAD = 24;
/** 单个类型块最多堆叠的节点数，超出另起一列 */
const MAX_ROWS = 10;
/** 行宽上限，超过换行；初始视图按此宽度适配（k ≤ 1） */
const MAX_ROW_W = 1800;
const MIN_K = 0.1;
const MAX_K = 3;
/** 聚焦时保留的跳数 */
const FOCUS_HOPS = 2;

interface Pos {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Layout {
  pos: Map<string, Pos>;
  /** 行 = 本体层（自上而下） */
  rows: { key: string; name: string; description: string; y: number; h: number }[];
  /** 节点所属行的序号，用于判断连线是否向上回指 */
  rowOf: Map<string, number>;
  /** 类型块小标题（类型 key + 位置 + 数量） */
  groups: { type: string; x: number; y: number; count: number }[];
  width: number;
  height: number;
}
interface View {
  x: number;
  y: number;
  k: number;
}
type Scope = 'all' | 'enterprise' | 'reference';
interface Block {
  type: string;
  nodes: Node[];
}
/** 行内的一行类型块：块从左到右排列，高度取最高块 */
interface Line {
  blocks: (Block & { cols: number; w: number })[];
  w: number;
  h: number;
}

/** 行 = 本体层；行内按模式顺序排列类型块，块内企业节点在前、参考节点在后，再按 sortOrder / 名称排序，列优先堆叠 */
function layoutGraph(payload: Payload): Layout {
  const { schema, graph } = payload;
  const pos = new Map<string, Pos>();
  const rows: Layout['rows'] = [];
  const rowOf = new Map<string, number>();
  const groups: Layout['groups'] = [];
  let y = PAD;
  let width = 0;
  schema.layers.forEach((layer, rowIdx) => {
    const blocks = schema.nodeTypes
      .filter((t) => t.layer === layer.key)
      .map((t) => ({
        type: t.key,
        nodes: graph.nodes
          .filter((n) => n.type === t.key)
          .sort((a, b) => Number(a.enterpriseId === null) - Number(b.enterpriseId === null) || (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name, 'zh-CN')),
      }))
      .filter((b) => b.nodes.length > 0);
    // 把类型块按顺序装进行内，超过 MAX_ROW_W 换行
    const lines: Line[] = [];
    let cur: Line = { blocks: [], w: 0, h: 0 };
    for (const b of blocks) {
      const cols = Math.ceil(b.nodes.length / MAX_ROWS);
      const w = cols * NODE_W + (cols - 1) * GAP_X;
      if (cur.blocks.length && cur.w + GAP_X * 2 + w > MAX_ROW_W) {
        lines.push(cur);
        cur = { blocks: [], w: 0, h: 0 };
      }
      cur.blocks.push({ ...b, cols, w });
      cur.w += (cur.blocks.length > 1 ? GAP_X * 2 : 0) + w;
      cur.h = Math.max(cur.h, GROUP_H + Math.min(b.nodes.length, MAX_ROWS) * (NODE_H + GAP_Y) - GAP_Y);
    }
    if (cur.blocks.length) lines.push(cur);
    const rowY = y;
    let ly = rowY + HEAD_H;
    for (const line of lines) {
      let x = PAD;
      for (const b of line.blocks) {
        groups.push({ type: b.type, x, y: ly, count: b.nodes.length });
        b.nodes.forEach((n, i) => {
          pos.set(n.id, { x: x + Math.floor(i / MAX_ROWS) * (NODE_W + GAP_X), y: ly + GROUP_H + (i % MAX_ROWS) * (NODE_H + GAP_Y), w: NODE_W, h: NODE_H });
          rowOf.set(n.id, rowIdx);
        });
        x += b.w + GAP_X * 2;
      }
      width = Math.max(width, x - GAP_X * 2 + PAD);
      ly += line.h + GAP_Y * 2;
    }
    const h = HEAD_H + (lines.length ? ly - (rowY + HEAD_H) : NODE_H) + PAD;
    rows.push({ key: layer.key, name: layer.name, description: layer.description ?? '', y: rowY, h });
    y = rowY + h + GAP_Y * 2;
  });
  return { pos, rows, rowOf, groups, width: Math.max(width, 1200), height: y - GAP_Y * 2 };
}

function zoomAt(v: View, mx: number, my: number, factor: number): View {
  const k = Math.min(MAX_K, Math.max(MIN_K, v.k * factor));
  const r = k / v.k;
  return { k, x: mx - (mx - v.x) * r, y: my - (my - v.y) * r };
}

/** 连线：按两框相对位置选择水平 / 垂直锚点，返回贝塞尔路径与中点（用于放置关系名）；同一行内的边加弧度，避免与纵向主线混在一起 */
function edgeGeom(a: Pos, b: Pos, sameRow: boolean): { d: string; mx: number; my: number } {
  const acx = a.x + a.w / 2;
  const bcx = b.x + b.w / 2;
  const acy = a.y + a.h / 2;
  const bcy = b.y + b.h / 2;
  const horizontal = b.x >= a.x + a.w || a.x >= b.x + b.w;
  let x1: number, y1: number, x2: number, y2: number, c1x: number, c1y: number, c2x: number, c2y: number;
  if (horizontal) {
    const toRight = b.x >= a.x + a.w;
    x1 = toRight ? a.x + a.w : a.x;
    y1 = acy;
    x2 = toRight ? b.x : b.x + b.w;
    y2 = bcy;
    const dx = Math.max(24, Math.abs(x2 - x1) / 2);
    const bulge = sameRow ? 32 * (toRight ? 1 : -1) : 0;
    c1x = toRight ? x1 + dx : x1 - dx;
    c1y = y1 + bulge;
    c2x = toRight ? x2 - dx : x2 + dx;
    c2y = y2 + bulge;
  } else {
    const down = b.y >= a.y + a.h;
    x1 = acx;
    y1 = down ? a.y + a.h : a.y;
    x2 = bcx;
    y2 = down ? b.y : b.y + b.h;
    const dy = Math.max(16, Math.abs(y2 - y1) / 2);
    const bulge = sameRow ? 48 : 0;
    c1x = x1 + bulge;
    c1y = down ? y1 + dy : y1 - dy;
    c2x = x2 + bulge;
    c2y = down ? y2 - dy : y2 + dy;
  }
  return { d: `M${x1},${y1} C${c1x},${c1y} ${c2x},${c2y} ${x2},${y2}`, mx: (x1 + 3 * c1x + 3 * c2x + x2) / 8, my: (y1 + 3 * c1y + 3 * c2y + y2) / 8 };
}

const trunc = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const metaOf = (n: Node) => {
  const parts = [n.enterpriseId === null ? '参考' : shortId(n.id)];
  if (n.maturity) parts.push(`${n.maturity.model === 'dcmm' ? 'DCMM' : '成熟度'} ${n.maturity.current}${n.maturity.target ? `→${n.maturity.target}` : ''}`);
  if (n.roi) parts.push('ROI');
  return parts.join(' · ');
};

const SCOPES: [Scope, string][] = [
  ['all', '全部'],
  ['enterprise', '仅企业'],
  ['reference', '仅参考'],
];

export function GraphCanvas({
  payload,
  selected,
  onSelect,
  onAdd,
  layerFilter = null,
  onClearLayerFilter,
}: {
  payload: Payload;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onAdd: () => void;
  /** 只看某个本体图层（从战略蓝图点进来）；null 表示不过滤 */
  layerFilter?: string | null;
  onClearLayerFilter?: () => void;
}) {
  const { schema, graph } = payload;
  // 按蓝图图层过滤时只用该层排版（一行），否则过滤后的节点会缩在全图布局的一角看不清
  const layout = useMemo(
    () => layoutGraph(layerFilter ? { ...payload, schema: { ...payload.schema, layers: payload.schema.layers.filter((l) => l.key === layerFilter) } } : payload),
    [payload, layerFilter],
  );
  const typeName = Object.fromEntries(schema.nodeTypes.map((t) => [t.key, t.name]));
  const relName = Object.fromEntries(schema.relationTypes.map((r) => [r.key, r.name]));
  const typeLayer = Object.fromEntries(schema.nodeTypes.map((t) => [t.key, t.layer]));

  const wrapRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [vp, setVp] = useState({ w: 0, h: 0 });
  const [scope, setScope] = useState<Scope>('all');
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [focus, setFocus] = useState(false);
  const [query, setQuery] = useState('');
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const drag = useRef<{ sx: number; sy: number; vx: number; vy: number; moved: boolean } | null>(null);
  const fittedFor = useRef('');

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setVp({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 按宽度适配（k ≤ 1）：保证节点可读，高度靠平移浏览，不把全图缩成一团
  const fit = useCallback(() => {
    if (!vp.w || !vp.h) return;
    const k = Math.min(vp.w / layout.width, 1) * 0.96;
    setView({ k, x: (vp.w - layout.width * k) / 2, y: Math.max(PAD * k, (vp.h - layout.height * k) / 2) });
  }, [vp, layout]);
  const zoomCenter = (factor: number) => setView((v) => zoomAt(v, vp.w / 2, vp.h / 2, factor));

  // 首次拿到容器尺寸（或切换企业 / 图层过滤）时适应画布
  const fitKey = `${payload.enterprise.id}|${layerFilter ?? ''}`;
  useEffect(() => {
    if (vp.w && fittedFor.current !== fitKey) {
      fittedFor.current = fitKey;
      fit();
    }
  }, [vp, fitKey, fit]);

  // 滚轮以鼠标为中心缩放（原生监听以便 preventDefault 阻止页面滚动）
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const step = e.deltaMode === 1 ? 0.05 : e.deltaMode === 2 ? 1 : 0.0015;
      setView((v) => zoomAt(v, e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * step)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onSelect(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, onSelect]);

  // 可见性：范围 → 类型过滤 → 聚焦邻域；搜索只淡化不匹配的节点
  const adjacency = useMemo(() => {
    const m = new Map<string, Set<string>>();
    const link = (a: string, b: string) => m.get(a)?.add(b);
    for (const n of graph.nodes) m.set(n.id, new Set());
    for (const e of graph.edges) {
      link(e.fromId, e.toId);
      link(e.toId, e.fromId);
    }
    return m;
  }, [graph]);
  const neighborhood = useMemo(() => {
    if (!selected) return null;
    const set = new Set<string>([selected]);
    let frontier = [selected];
    for (let hop = 0; hop < FOCUS_HOPS; hop++) {
      const next: string[] = [];
      for (const id of frontier)
        for (const nb of adjacency.get(id) ?? [])
          if (!set.has(nb)) {
            set.add(nb);
            next.push(nb);
          }
      frontier = next;
    }
    return set;
  }, [selected, adjacency]);
  const q = query.trim();
  /** 类型是否被隐藏：图例里手动关掉的，或不在当前蓝图图层过滤范围内的 */
  const isOff = (type: string) => !!hidden[type] || (layerFilter != null && typeLayer[type] !== layerFilter);
  const visSet = useMemo(
    () => {
      const inScope = (n: Node) => (scope === 'enterprise' ? n.enterpriseId !== null : scope === 'reference' ? n.enterpriseId === null : true);
      return new Set(
        graph.nodes
          .filter((n) => inScope(n) && !hidden[n.type] && !(layerFilter != null && typeLayer[n.type] !== layerFilter) && !(focus && neighborhood && !neighborhood.has(n.id)))
          .map((n) => n.id),
      );
    },
    [graph.nodes, scope, hidden, layerFilter, focus, neighborhood],
  );
  const match = (n: Node) => !q || n.name.includes(q) || n.id.includes(q) || (n.summary ?? '').includes(q);

  const focusId = hover?.id ?? selected;
  const visibleEdges = graph.edges.filter((e) => visSet.has(e.fromId) && visSet.has(e.toId));
  const hotEdges = focusId ? visibleEdges.filter((e) => e.fromId === focusId || e.toId === focusId) : [];
  const neighborSet = new Set([focusId ?? '', ...hotEdges.flatMap((e) => [e.fromId, e.toId])]);
  const hoverNode = hover ? graph.nodes.find((n) => n.id === hover.id) : undefined;
  const spineTypes = useMemo(() => new Set(schema.relationTypes.filter((r) => r.spine).map((r) => r.key)), [schema.relationTypes]);
  /** 行头数量：可见 / 总数（全部可见时只显示总数） */
  const rowLabel = (rowKey: string) => {
    const rowIdx = schema.layers.findIndex((l) => l.key === rowKey);
    const inRow = graph.nodes.filter((n) => layout.rowOf.get(n.id) === rowIdx);
    const shown = inRow.filter((n) => visSet.has(n.id)).length;
    return shown === inRow.length ? `${inRow.length}` : `${shown}/${inRow.length}`;
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.moved) setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }));
  };
  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d && !d.moved) onSelect(null);
  };
  const hoverAt = (id: string) => (e: ReactPointerEvent<SVGGElement>) => {
    const r = wrapRef.current?.getBoundingClientRect();
    if (!r) return;
    setHover({ id, x: e.clientX - r.left, y: e.clientY - r.top });
  };
  const anyHidden = Object.values(hidden).some(Boolean) || layerFilter != null;
  const k = view.k;

  return (
    <div className="card flex h-[calc(100vh-13rem)] min-h-[520px] flex-col overflow-hidden">
      <div className="toolbar border-b border-slate-200 px-3 py-2">
        <input className="search" placeholder="搜索节点…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="segmented">
          {SCOPES.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={scope === key} onClick={() => setScope(key)}>
              {label}
            </button>
          ))}
        </span>
        <button type="button" className="btn btn-ghost btn-sm" aria-pressed={focus} disabled={!selected} onClick={() => setFocus((f) => !f)} title={selected ? '只显示所选节点的两跳邻域' : '先在图中选中一个节点'}>
          聚焦邻域
        </button>
        {layerFilter ? (
          <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs text-indigo-900">
            蓝图图层：{schema.layers.find((l) => l.key === layerFilter)?.name ?? layerFilter}
            <button type="button" className="text-indigo-500 hover:text-indigo-900" onClick={onClearLayerFilter} title="取消图层过滤" aria-label="取消图层过滤">
              ×
            </button>
          </span>
        ) : null}
        {anyHidden ? (
          <button
            type="button"
            className="text-xs text-blue-700 hover:underline"
            onClick={() => {
              setHidden({});
              onClearLayerFilter?.();
            }}
          >
            显示全部类型
          </button>
        ) : null}
        <span className="text-[11px] text-slate-500">
          {visSet.size} / {graph.nodes.length} 节点 · {visibleEdges.length} 关系
        </span>
        <button type="button" className="btn btn-primary btn-sm" onClick={onAdd}>
          新增节点
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="w-52 shrink-0 overflow-y-auto border-r border-slate-200 bg-slate-50/60 p-3">
          {schema.layers.map((layer) => {
            const types = schema.nodeTypes.filter((t) => t.layer === layer.key);
            if (!types.length) return null;
            return (
              <div key={layer.key} className="mb-3">
                <div className="mb-1 text-[11px] font-semibold text-slate-500" title={layer.description}>
                  {layer.name}
                </div>
                <ul className="space-y-0.5">
                  {types.map((t) => {
                    const total = graph.nodes.filter((n) => n.type === t.key).length;
                    const shown = graph.nodes.filter((n) => n.type === t.key && visSet.has(n.id)).length;
                    const off = isOff(t.key);
                    return (
                      <li key={t.key}>
                        <button
                          type="button"
                          aria-pressed={!off}
                          title={t.description}
                          onClick={() => setHidden((h) => ({ ...h, [t.key]: !h[t.key] }))}
                          className={`flex w-full items-center gap-1.5 rounded px-1.5 py-0.5 text-left text-xs ${off ? 'text-slate-400' : 'text-slate-700 hover:bg-slate-200/60'}`}
                        >
                          <span className={`h-2.5 w-2.5 shrink-0 rounded-sm border ${TYPE_STYLE[t.key] ?? 'border-slate-300 bg-slate-100'} ${off ? 'opacity-40' : ''}`} />
                          <span className="truncate">{t.name}</span>
                          <span className="ml-auto text-[11px] text-slate-400">
                            {shown}
                            <span className="text-slate-300">/{total}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
          <div className="mt-4 border-t border-slate-200 pt-3 text-[11px] text-slate-500">
            <div className="mb-1.5 font-semibold text-slate-600">图例</div>
            <ul className="space-y-1">
              <li className="flex items-center gap-2">
                <svg width="24" height="12" aria-hidden="true">
                  <rect x="1" y="1" width="22" height="10" rx="2" fill="#fff" stroke="#64748b" />
                </svg>
                实线边框：已确认
              </li>
              <li className="flex items-center gap-2">
                <svg width="24" height="12" aria-hidden="true">
                  <rect x="1" y="1" width="22" height="10" rx="2" fill="#fff" stroke="#64748b" strokeDasharray="3 2" />
                </svg>
                虚线边框：假设（待核验）
              </li>
              <li className="flex items-center gap-2">
                <svg width="24" height="12" aria-hidden="true">
                  <rect x="1" y="1" width="22" height="10" rx="2" fill="#f1f5f9" stroke="#cbd5e1" strokeDasharray="2 2" />
                </svg>
                浅色：行业参考模板节点（只读）
              </li>
              <li className="flex items-center gap-2">
                <svg width="24" height="12" aria-hidden="true">
                  <line x1="1" y1="6" x2="23" y2="6" stroke="#475569" strokeWidth="1.6" />
                  <line x1="1" y1="6" x2="23" y2="6" stroke="#fff" strokeWidth="0.8" className="flow-dash" />
                </svg>
                实线连线（流动短划标示走向）：转型主线（触发 → 评估 → 目标 → 能力 → 流程 → 数据，应用部署于技术，举措分解为项目并建设）
              </li>
              <li className="flex items-center gap-2">
                <svg width="24" height="12" aria-hidden="true">
                  <line x1="1" y1="6" x2="23" y2="6" stroke="#94a3b8" strokeDasharray="6 4" />
                </svg>
                虚线连线：治理 / 依赖 / 支撑等支线；向上回指的边也为虚线
              </li>
              <li className="flex items-center gap-2">
                <svg width="24" height="12" aria-hidden="true">
                  <line x1="1" y1="6" x2="23" y2="6" stroke="#2563eb" strokeWidth="2" />
                </svg>
                蓝色连线：悬停 / 选中节点的邻域
              </li>
            </ul>
          </div>
        </aside>

        <div ref={wrapRef} className="relative min-w-0 flex-1 overflow-hidden bg-slate-50">
          <svg className="h-full w-full cursor-grab touch-none select-none active:cursor-grabbing" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} role="img" aria-label={`${payload.enterprise.name}企业图谱`}>
            <defs>
              <marker id="ont-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
                <path d="M0,0 L10,5 L0,10 z" fill="#94a3b8" />
              </marker>
              <marker id="ont-arrow-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
                <path d="M0,0 L10,5 L0,10 z" fill="#2563eb" />
              </marker>
            </defs>
            <g transform={`translate(${view.x} ${view.y}) scale(${k})`}>
              {/* 行 = 本体层：隔行底色 + 行头（层名 · 数量 · 一句话说明） */}
              {layout.rows.map((row, i) => (
                <g key={row.key} pointerEvents="none">
                  <rect x={0} y={row.y} width={layout.width} height={row.h} rx={12} fill={i % 2 ? '#eef2f7' : '#f8fafc'} />
                  <rect x={0} y={row.y} width={layout.width} height={HEAD_H} rx={12} fill="#e2e8f0" fillOpacity={0.7} />
                  <rect x={0} y={row.y + HEAD_H / 2} width={layout.width} height={HEAD_H / 2} fill="#e2e8f0" fillOpacity={0.7} />
                  <text x={PAD} y={row.y + 19} fontSize={12} fontWeight={600} fill="#475569">
                    {row.name}
                    <tspan fontSize={10} fill="#64748b" dx={8}>
                      {rowLabel(row.key)}
                    </tspan>
                  </text>
                  <text x={PAD + row.name.length * 12 + 56} y={row.y + 19} fontSize={10} fill="#64748b">
                    {row.description}
                  </text>
                </g>
              ))}
              {layout.groups.map((g) => (
                <g key={`${g.type}@${g.x},${g.y}`} pointerEvents="none">
                  <text x={g.x} y={g.y + 12} fontSize={10} fontWeight={600} fill="#64748b" letterSpacing={0.3}>
                    {typeName[g.type] ?? g.type}
                    <tspan fontSize={9} fill="#94a3b8" dx={4}>
                      {g.count}
                    </tspan>
                  </text>
                </g>
              ))}
              {visibleEdges.map((e, i) => {
                const a = layout.pos.get(e.fromId);
                const b = layout.pos.get(e.toId);
                if (!a || !b) return null;
                const hot = focusId === e.fromId || focusId === e.toId;
                const spine = spineTypes.has(e.type);
                // 向上回指（终点在上方行）的边一律虚线；同一行内的边加弧度
                const back = (layout.rowOf.get(e.toId) ?? 0) < (layout.rowOf.get(e.fromId) ?? 0);
                const sameRow = layout.rowOf.get(e.toId) === layout.rowOf.get(e.fromId);
                const g = edgeGeom(a, b, sameRow);
                const dimmed = focusId !== null && !hot;
                return (
                  <g key={i}>
                    <path
                      d={g.d}
                      fill="none"
                      stroke={hot ? '#2563eb' : spine ? '#475569' : '#94a3b8'}
                      strokeWidth={hot ? 1.8 : spine ? 1.4 : 0.9}
                      strokeOpacity={focusId ? (hot ? 1 : 0.06) : spine ? 0.75 : 0.4}
                      strokeDasharray={back ? '3 3' : spine ? undefined : '6 4'}
                      markerEnd={hot ? 'url(#ont-arrow-hot)' : 'url(#ont-arrow)'}
                    />
                    {/* 主线流向：白色短划沿路径（起点 → 终点）流动；向上回指的边不标 */}
                    {spine && !back && !dimmed ? (
                      <path d={g.d} fill="none" stroke="#fff" strokeOpacity={0.8} strokeWidth={0.8} className="flow-dash" pointerEvents="none" />
                    ) : null}
                  </g>
                );
              })}
              {hotEdges.map((e, i) => {
                const a = layout.pos.get(e.fromId);
                const b = layout.pos.get(e.toId);
                if (!a || !b) return null;
                const g = edgeGeom(a, b, layout.rowOf.get(e.toId) === layout.rowOf.get(e.fromId));
                const label = relName[e.type] ?? e.type;
                const w = (label.length * 11 + 10) / k;
                const h = 16 / k;
                return (
                  <g key={`label-${i}`} pointerEvents="none">
                    <rect x={g.mx - w / 2} y={g.my - h / 2} width={w} height={h} rx={4 / k} fill="#fff" stroke="#bfdbfe" />
                    <text x={g.mx} y={g.my} fontSize={11 / k} textAnchor="middle" dominantBaseline="central" fill="#1d4ed8">
                      {label}
                    </text>
                  </g>
                );
              })}
              {graph.nodes.map((n) => {
                const p = layout.pos.get(n.id);
                if (!p || !visSet.has(n.id)) return null;
                const c = TYPE_COLOR[n.type] ?? TYPE_COLOR.indicator!;
                const isFocus = focusId === n.id;
                const hot = isFocus || neighborSet.has(n.id);
                const dim = (focusId !== null && !hot) || (!!q && !match(n));
                return (
                  <g
                    key={n.id}
                    transform={`translate(${p.x},${p.y})`}
                    opacity={dim ? 0.22 : 1}
                    className="cursor-pointer"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect(n.id);
                    }}
                    onPointerEnter={hoverAt(n.id)}
                    onPointerMove={hoverAt(n.id)}
                    onPointerLeave={() => setHover(null)}
                  >
                    <rect
                      width={NODE_W}
                      height={NODE_H}
                      rx={6}
                      fill={c.fill}
                      fillOpacity={n.enterpriseId === null ? 0.55 : 1}
                      stroke={isFocus ? '#2563eb' : c.stroke}
                      strokeWidth={isFocus ? 2 : hot ? 1.4 : 1}
                      strokeDasharray={n.enterpriseId === null ? '2 2' : n.status === 'hypothesis' ? '5 3' : undefined}
                    />
                    {selected === n.id ? <rect x={-4} y={-4} width={NODE_W + 8} height={NODE_H + 8} rx={8} fill="none" stroke="#2563eb" strokeWidth={1.5} /> : null}
                    <circle cx={13} cy={NODE_H / 2} r={4} fill={n.status === 'confirmed' ? c.stroke : '#fff'} stroke={c.text} strokeWidth={1.2} />
                    <text x={24} y={19} fontSize={12} fontWeight={500} fill={c.text}>
                      {trunc(n.name, 11)}
                    </text>
                    <text x={24} y={35} fontSize={10} fill="#64748b">
                      {trunc(metaOf(n), 22)}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>

          {hoverNode ? (
            <div
              className="pointer-events-none absolute z-10 max-w-[300px] rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg"
              style={{ left: Math.min(hover!.x + 14, vp.w - 316), top: Math.min(hover!.y + 14, vp.h - 120) }}
            >
              <div className="flex items-center gap-1.5">
                <span className={`badge ${TYPE_STYLE[hoverNode.type] ?? 'bg-slate-100 text-slate-600'}`}>{typeName[hoverNode.type] ?? hoverNode.type}</span>
                <span className="font-mono text-[10px] text-slate-400">{hoverNode.id}</span>
              </div>
              <div className="mt-1 font-medium text-slate-900">{hoverNode.name}</div>
              {hoverNode.summary ? <p className="mt-0.5 line-clamp-3 text-slate-600">{hoverNode.summary}</p> : null}
              <p className="mt-1 text-[11px] text-slate-500">
                {hoverNode.status === 'hypothesis' ? '假设 · 待核验' : '已确认'}
                {hoverNode.enterpriseId === null ? ' · 行业参考模板（只读）' : ''}
              </p>
            </div>
          ) : null}

          <div className="pointer-events-none absolute bottom-3 left-3 rounded bg-white/90 px-2 py-1 text-[11px] text-slate-500 shadow-sm">滚轮缩放 · 拖拽平移 · 点击节点查看详情 · Esc 取消选中</div>
          <div className="absolute bottom-3 right-3 flex overflow-hidden rounded-md border border-slate-200 bg-white text-slate-700 shadow-sm">
            <button type="button" className="px-2.5 py-1 text-sm hover:bg-slate-100" onClick={() => zoomCenter(1.25)} aria-label="放大">
              +
            </button>
            <button type="button" className="border-l border-slate-200 px-2.5 py-1 text-sm hover:bg-slate-100" onClick={() => zoomCenter(0.8)} aria-label="缩小">
              −
            </button>
            <button type="button" className="border-l border-slate-200 px-2 py-1 text-[11px] hover:bg-slate-100" onClick={fit} title="按画布宽度适配，不缩小到看不清">
              适应宽度
            </button>
            <button type="button" className="border-l border-slate-200 px-2 py-1 text-[11px] hover:bg-slate-100" onClick={() => setView({ k: 1, x: 0, y: 0 })} title="按 100% 显示，回到左上角">
              1:1
            </button>
            <span className="border-l border-slate-200 px-2 py-1 text-[11px] tabular-nums text-slate-500">{Math.round(k * 100)}%</span>
          </div>
        </div>
      </div>
    </div>
  );
}

'use client';

// 分析区块：一、优先级矩阵与四档行动（气泡图 + 档位卡片 + 折叠明细表）→ 二、价值链各环节 + 价值视图 / 举措 ROI / 成效追溯链 → 三、复盘覆盖 / 本体校验；关键指标在页面顶部总览条，点击条目跳到图谱中对应节点
import { useState, type ReactNode } from 'react';
import { QUADRANT, TYPE_STYLE, fmt, shortId, type Node, type Payload } from './types';

interface Props {
  payload: Payload;
  onOpenNode: (id: string) => void;
}

function Card({ title, sub, children, className = '' }: { title: string; sub?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`card min-w-0 p-4 ${className}`}>
      <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      {sub ? <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{sub}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}
const th = 'border-b border-slate-200 py-1.5 pr-3 text-left text-[11px] font-semibold text-slate-500';
const td = 'border-b border-slate-100 py-1.5 pr-3 text-xs text-slate-700';
// 短字段（数字、档位、日期等）不折行，列宽收缩到内容宽度，把剩余宽度让给长文本列
const thN = `${th} w-px whitespace-nowrap`;
const tdN = `${td} whitespace-nowrap`;
const pct = (v: number) => `${(v * 100).toFixed(0)}%`;

/** 四档的定义：判定规则与建议动作（阈值与 core 的 quadrant 一致：影响 ≥ 2 为影响大，难度 ≥ 3 为难度高） */
const TIERS = [
  { key: '速赢', rule: '影响大、难度低', action: '优先排期：纳入当前项目或小步快跑，尽快见效' },
  { key: '重点攻关', rule: '影响大、难度高', action: '单独立项：分阶段推进，先补基础能力' },
  { key: '顺手做', rule: '影响小、难度低', action: '顺带完成：随相关工作一起做，不单独投入' },
  { key: '暂缓', rule: '影响小、难度高', action: '只跟踪：暂不投入，条件成熟再议' },
] as const;
type MatrixEntry = Payload['views']['matrix'][number];
const tierRank = (q: string) => TIERS.findIndex((t) => t.key === q);

/** 四档的配色（矩阵气泡与档位卡片共用） */
const TIER_COLOR: Record<string, string> = { 速赢: '#10b981', 重点攻关: '#f59e0b', 顺手做: '#0ea5e9', 暂缓: '#94a3b8' };
const TIER_TINT: Record<string, string> = { 速赢: '#ecfdf5', 重点攻关: '#fffbeb', 顺手做: '#f0f9ff', 暂缓: '#f8fafc' };

/** 回应状态：all = 全部已回应（实心），none = 全部未回应（空心虚线），mixed = 部分回应（半实心） */
type Responded = 'all' | 'none' | 'mixed';
export interface Bubble {
  key: string;
  difficulty: number;
  impact: number;
  quadrant: string;
  responded: Responded;
  entries: MatrixEntry[];
}
/** 气泡按坐标合并：同一（难度、影响面）位置只画一个气泡，避免相互遮挡 */
export const bubbleKey = (e: MatrixEntry) => `${e.difficulty}|${e.impact}`;

/** 把同一位置（难度、影响面）的评估合并成一个气泡，并汇总回应状态 */
export function groupBubbles(entries: MatrixEntry[]): Bubble[] {
  const groups = new Map<string, Bubble>();
  for (const e of entries) {
    const key = bubbleKey(e);
    const g = groups.get(key) ?? { key, difficulty: e.difficulty, impact: e.impact, quadrant: e.quadrant, responded: e.responses.length + e.engagements.length > 0 ? 'all' : 'none', entries: [] };
    g.entries.push(e);
    if (e.responses.length + e.engagements.length > 0) {
      if (g.responded === 'none') g.responded = 'mixed';
    } else if (g.responded === 'all') g.responded = 'mixed';
    groups.set(key, g);
  }
  return [...groups.values()];
}

/** 优先级矩阵：纵轴 = 影响面（影响的成效数），横轴 = 难度（需补齐的能力数）；同一位置的多条评估合并为一个气泡并标数量，气泡大小 = 差距能力数，实心 = 全部已回应、半实心 = 部分回应、空心虚线 = 全部未回应；点击气泡在右侧列出评估 */
function PriorityMatrix({ entries, activeKey, onSelect }: { entries: MatrixEntry[]; activeKey: string | null; onSelect: (key: string | null) => void }) {
  const W = 480;
  const H = 320;
  const L = 40;
  const R = 12;
  const T = 14;
  const B = 36;
  const maxX = Math.max(3, ...entries.map((e) => e.difficulty));
  const maxY = Math.max(2, ...entries.map((e) => e.impact));
  // 坐标留出 0.3 的边距，让 0 值的气泡不压在坐标轴上
  const x = (d: number) => L + ((d + 0.3) / (maxX + 0.6)) * (W - L - R);
  const y = (i: number) => H - B - ((i + 0.3) / (maxY + 0.6)) * (H - T - B);
  const bx = x(2.5);
  const by = y(1.5);
  const bubbles = groupBubbles(entries);
  const radius = (b: Bubble) => 9 + Math.sqrt(Math.max(...b.entries.map((e) => e.capabilities.length))) * 3;
  const respondedLabel: Record<Responded, string> = { all: '全部已回应', none: '全部未回应', mixed: '部分已回应' };
  const corner = (tx: number, ty: number, q: string, anchor: 'start' | 'end') => (
    <text x={tx} y={ty} fontSize={11} fontWeight={600} textAnchor={anchor} fill={TIER_COLOR[q]}>
      {q}
    </text>
  );
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="优先级矩阵：影响面 × 解决难度">
      <rect x={L} y={T} width={bx - L} height={by - T} fill={TIER_TINT['速赢']} />
      <rect x={bx} y={T} width={W - R - bx} height={by - T} fill={TIER_TINT['重点攻关']} />
      <rect x={L} y={by} width={bx - L} height={H - B - by} fill={TIER_TINT['顺手做']} />
      <rect x={bx} y={by} width={W - R - bx} height={H - B - by} fill={TIER_TINT['暂缓']} />
      <line x1={bx} y1={T} x2={bx} y2={H - B} stroke="#cbd5e1" strokeDasharray="3 3" />
      <line x1={L} y1={by} x2={W - R} y2={by} stroke="#cbd5e1" strokeDasharray="3 3" />
      <line x1={L} y1={H - B} x2={W - R} y2={H - B} stroke="#94a3b8" />
      <line x1={L} y1={T} x2={L} y2={H - B} stroke="#94a3b8" />
      {Array.from({ length: maxX }, (_, i) => i + 1).map((d) => (
        <g key={d}>
          <line x1={x(d)} y1={H - B} x2={x(d)} y2={H - B + 4} stroke="#94a3b8" />
          <text x={x(d)} y={H - B + 16} fontSize={10} textAnchor="middle" fill="#64748b">
            {d}
          </text>
        </g>
      ))}
      {Array.from({ length: maxY }, (_, i) => i + 1).map((i) => (
        <g key={i}>
          <line x1={L - 4} y1={y(i)} x2={L} y2={y(i)} stroke="#94a3b8" />
          <text x={L - 8} y={y(i) + 3} fontSize={10} textAnchor="end" fill="#64748b">
            {i}
          </text>
        </g>
      ))}
      <text x={(L + W - R) / 2} y={H - 6} fontSize={10} textAnchor="middle" fill="#475569">
        解决难度 →（需补齐的能力数）
      </text>
      <text transform={`rotate(-90 12 ${(T + H - B) / 2})`} x={12} y={(T + H - B) / 2} fontSize={10} textAnchor="middle" fill="#475569">
        影响面 ↑（影响的成效数）
      </text>
      {corner(L + 8, T + 14, '速赢', 'start')}
      {corner(W - R - 8, T + 14, '重点攻关', 'end')}
      {corner(L + 8, H - B - 8, '顺手做', 'start')}
      {corner(W - R - 8, H - B - 8, '暂缓', 'end')}
      {bubbles.map((b) => {
        const sel = activeKey === b.key;
        const cx = x(b.difficulty);
        const cy = y(b.impact);
        const r = radius(b);
        const color = TIER_COLOR[b.quadrant] ?? '#94a3b8';
        const hollow = b.responded === 'none';
        const textFill = b.responded === 'all' ? '#fff' : color;
        return (
          <g key={b.key} className="cursor-pointer" onClick={() => onSelect(sel ? null : b.key)}>
            <title>{`${b.quadrant} · ${b.entries.length} 条评估（影响 ${b.impact}、难度 ${b.difficulty}、${respondedLabel[b.responded]}）\n${b.entries.map((e) => e.assessment.name).join('\n')}`}</title>
            {sel ? <circle cx={cx} cy={cy} r={r + 4} fill="none" stroke="#0f172a" strokeWidth={1} strokeDasharray="2 2" /> : null}
            <circle cx={cx} cy={cy} r={r} fill={hollow ? '#fff' : color} fillOpacity={0.9} stroke={color} strokeWidth={hollow ? 2 : 1} strokeDasharray={hollow ? '3 2' : undefined} />
            {/* 部分回应：左半边留白表示未回应的部分 */}
            {b.responded === 'mixed' ? <path d={`M ${cx} ${cy - r} A ${r} ${r} 0 0 0 ${cx} ${cy + r} Z`} fill="#fff" fillOpacity={0.9} /> : null}
            <text x={cx} y={cy + 4} fontSize={11} fontWeight={700} textAnchor="middle" fill={textFill} stroke={b.responded === 'mixed' ? '#fff' : 'none'} strokeWidth={b.responded === 'mixed' ? 3 : 0} paintOrder="stroke">
              {b.entries.length}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** 评估 → 行动：先用矩阵看全局（影响面 × 难度，气泡大小 = 差距能力数），再看四档该怎么做，最后用明细表核对每条评估的成效 / 差距 / 回应 */
function AssessmentPanel({ payload, onOpenNode }: Props) {
  const entries = payload.views.matrix;
  const [selected, setSelected] = useState<string | null>(null);
  const [tier, setTier] = useState('全部');
  const of = (k: string) => entries.filter((e) => e.quadrant === k);
  const responded = (e: MatrixEntry) => e.responses.length > 0 || e.engagements.length > 0;
  const fromProject = (e: MatrixEntry) => typeof e.assessment.attrs?.platformProjectId === 'string';
  const unanswered = entries.filter((e) => !responded(e));
  const gapCount = new Set(entries.flatMap((e) => e.capabilities.map((c) => c.id))).size;
  const quick = of('速赢');
  const keyOpen = of('重点攻关').filter((e) => !responded(e));
  const rank = (a: MatrixEntry, b: MatrixEntry) => tierRank(a.quadrant) - tierRank(b.quadrant) || b.impact - a.impact || a.difficulty - b.difficulty;
  const sorted = entries.slice().sort(rank);
  // 默认选中排序最靠前的评估所在气泡，让右侧一进来就有内容
  const activeKey = selected ?? (sorted[0] ? bubbleKey(sorted[0]) : null);
  const active = entries.filter((e) => bubbleKey(e) === activeKey);
  const shown = (tier === '全部' ? entries : of(tier)).slice().sort(rank);
  const newProjectHref = `/projects/new?enterprise=${encodeURIComponent(payload.enterprise.id)}`;
  const names = (list: MatrixEntry[]) => list.slice(0, 3).map((e) => `「${e.assessment.name}」`).join('');
  if (!entries.length) {
    return (
      <div className="rounded-md border border-dashed border-slate-300 p-4 text-center">
        <p className="text-xs text-slate-600">企业图谱中还没有评估节点。</p>
        <p className="mt-1 text-[11px] text-slate-500">
          在「项目」中关联本企业开展咨询对话，每轮回复后会自动提取评估结论并同步到这里；或在「企业图谱」中新建评估节点，用「指出能力差距」连到能力。
        </p>
        <a href={newProjectHref} className="btn btn-primary mt-2 text-xs">
          新建咨询项目
        </a>
      </div>
    );
  }
  return (
    <div>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div>
          <PriorityMatrix entries={entries} activeKey={activeKey} onSelect={setSelected} />
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
            <span className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 rounded-full bg-emerald-500" />
              实心 = 全部已回应
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 rounded-full border border-emerald-500" style={{ background: 'linear-gradient(90deg, #fff 50%, #10b981 50%)' }} />
              半实心 = 部分回应
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 rounded-full border-2 border-dashed border-amber-500 bg-white" />
              空心虚线 = 尚未回应
            </span>
            <span>气泡大小 = 需补齐的能力数，数字 = 该位置的评估条数</span>
            <span className="text-slate-400">点击气泡查看评估，点击评估名定位到图谱</span>
          </div>
        </div>
        <div className="rounded-md border border-slate-200 p-2.5">
          <div className="text-[11px] font-semibold text-slate-500">{active.length ? `选中 · ${active[0].quadrant}（影响 ${active[0].impact} · 难度 ${active[0].difficulty}）` : '点击左侧气泡查看评估'}</div>
          <ul className="mt-1.5 space-y-1.5">
            {active.map((e) => (
              <li key={e.assessment.id} className="rounded bg-slate-50 px-2 py-1.5">
                <button type="button" className="text-left text-xs font-medium text-slate-900 hover:text-blue-700 hover:underline" onClick={() => onOpenNode(e.assessment.id)}>
                  {e.assessment.name}
                </button>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  影响 {e.outcomes.length} 项成效 · 需补齐 {e.capabilities.length} 项能力 · {responded(e) ? <span className="text-emerald-700">已回应</span> : <span className="text-amber-700">未回应</span>}
                  {fromProject(e) ? <span className="ml-1 text-violet-700">· 来自咨询项目</span> : null}
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {e.capabilities.slice(0, 4).map((n) => (
                    <button key={n.id} type="button" className="badge cursor-pointer bg-slate-100 text-slate-700 hover:ring-1 hover:ring-blue-400" onClick={() => onOpenNode(n.id)} title={n.id}>
                      {n.name}
                      {n.maturity ? ` ${n.maturity.current}${n.maturity.target ? `→${n.maturity.target}` : ''}` : ''}
                    </button>
                  ))}
                  {e.capabilities.length > 4 ? <span className="text-[11px] text-slate-400">+{e.capabilities.length - 4}</span> : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {TIERS.map((t) => {
          const list = of(t.key);
          const open = list.filter((e) => !responded(e)).length;
          const on = tier === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTier(on ? '全部' : t.key)}
              className={`rounded-md border bg-white p-2.5 text-left transition hover:shadow-sm ${on ? 'border-slate-800 ring-1 ring-slate-800' : 'border-slate-200'}`}
              style={{ borderLeft: `4px solid ${TIER_COLOR[t.key]}` }}
              title={on ? '再次点击取消筛选' : '在下方明细表中只看这一档'}
            >
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-semibold text-slate-900">{t.key}</span>
                <span className="text-xl font-semibold leading-none tabular-nums" style={{ color: TIER_COLOR[t.key] }}>
                  {list.length}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">{t.rule}</div>
              <div className="mt-1 text-[11px] leading-relaxed text-slate-700">{t.action}</div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {list.slice(0, 5).map((e) => (
                  <span key={e.assessment.id} title={e.assessment.name} className={`badge max-w-full truncate ${fromProject(e) ? 'bg-violet-50 text-violet-800' : `bg-slate-50 ${responded(e) ? 'text-slate-700' : 'text-amber-700'}`}`}>
                    {e.assessment.name}
                  </span>
                ))}
                {list.length > 5 ? <span className="text-[11px] text-slate-400">+{list.length - 5}</span> : null}
                {!list.length ? <span className="text-[11px] text-slate-400">暂无评估</span> : null}
              </div>
              {open ? <div className="mt-1 text-[11px] font-medium text-amber-700">{open} 条尚无回应</div> : null}
            </button>
          );
        })}
      </div>

      <div className="mt-3 flex flex-col gap-2 rounded-md bg-sky-50 px-3 py-2 md:flex-row md:items-center">
        <p className="flex-1 text-xs leading-relaxed text-slate-800">
          <span className="font-semibold text-sky-900">结论：</span>
          共 {entries.length} 条评估（尚无回应 {unanswered.length} 条），速赢 {quick.length} 条、重点攻关 {of('重点攻关').length} 条、顺手做 {of('顺手做').length} 条、暂缓 {of('暂缓').length} 条；共指出 {gapCount} 项能力差距。
          {quick.length ? `优先推进${names(quick)}${quick.length > 3 ? `等 ${quick.length} 条` : ''}；` : ''}
          {keyOpen.length ? `${names(keyOpen)}${keyOpen.length > 3 ? '等' : ''}影响大但尚无回应，建议立项；` : ''}
          {!quick.length && !keyOpen.length ? '当前没有需要优先推进的评估。' : ''}
        </p>
        <a href={newProjectHref} className="btn btn-primary shrink-0 text-xs">
          新建项目回应未回应的评估
        </a>
      </div>

      <details className="mt-3 group">
        <summary className="cursor-pointer select-none text-xs font-medium text-slate-700 hover:text-blue-700">明细表（{shown.length} 条：评估影响的成效、指出的能力差距与已有的回应）</summary>
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <span className="mr-1 text-[11px] text-slate-500">筛选</span>
          {['全部', ...TIERS.map((t) => t.key)].map((k) => (
            <button key={k} type="button" onClick={() => setTier(k)} className={`badge cursor-pointer ${tier === k ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
              {k} {k === '全部' ? entries.length : of(k).length}
            </button>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className="mt-2 w-full">
          <thead>
            <tr>
              <th className={th}>评估</th>
              <th className={thN}>档位</th>
              <th className={thN}>来源</th>
              <th className={th}>影响成效</th>
              <th className={th}>能力差距（现状 → 目标）</th>
              <th className={th}>回应情况</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => (
              <tr key={e.assessment.id}>
                <td className={`${td} max-w-[280px] align-top`}>
                  <button type="button" className="text-left text-xs text-slate-800 hover:text-blue-700 hover:underline" onClick={() => onOpenNode(e.assessment.id)}>
                    {e.assessment.name}
                  </button>
                  <div className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                    影响 {e.impact} 项成效 · 需补齐 {e.capabilities.length} 项能力
                  </div>
                </td>
                <td className={`${tdN} align-top`}>
                  <span className={`badge ${QUADRANT[e.quadrant]?.cls ?? ''}`}>{QUADRANT[e.quadrant]?.label ?? e.quadrant}</span>
                </td>
                <td className={`${tdN} align-top`}>
                  {typeof e.assessment.attrs?.platformProjectId === 'string' ? (
                    <a href={`/projects/${e.assessment.attrs.platformProjectId}`} className="badge bg-violet-100 text-violet-800 hover:ring-1 hover:ring-blue-400" title="来自咨询项目对话提取，点击打开项目">
                      咨询项目
                    </a>
                  ) : (
                    <span className="text-[11px] text-slate-500">图谱</span>
                  )}
                </td>
                <td className={`${td} align-top`}>
                  <div className="flex flex-wrap gap-1">{e.outcomes.length ? e.outcomes.map((n) => nodeChip(n, onOpenNode)) : <span className="text-[11px] text-slate-400">未关联成效</span>}</div>
                </td>
                <td className={`${td} align-top`}>
                  <div className="flex flex-wrap gap-1">
                    {e.capabilities.length ? (
                      e.capabilities.map((n) => (
                        <button key={n.id} type="button" className="badge cursor-pointer bg-slate-100 text-slate-700 hover:ring-1 hover:ring-blue-400" onClick={() => onOpenNode(n.id)} title={n.id}>
                          {n.name}
                          {n.maturity ? ` ${n.maturity.current}${n.maturity.target ? `→${n.maturity.target}` : ''}` : ''}
                        </button>
                      ))
                    ) : (
                      <span className="text-[11px] text-slate-400">未指出差距能力</span>
                    )}
                  </div>
                </td>
                <td className={`${td} align-top`}>
                  {e.responses.length || e.engagements.length ? (
                    <div className="flex flex-wrap gap-1">
                      {e.responses.map((n) => nodeChip(n, onOpenNode))}
                      {e.engagements.map((n) => {
                        const pid = n.attrs?.platformProjectId;
                        return typeof pid === 'string' ? (
                          <a key={n.id} href={`/projects/${pid}`} className="badge bg-violet-100 text-violet-800 hover:ring-1 hover:ring-blue-400" title={n.id}>
                            咨询项目 · {n.name}
                          </a>
                        ) : (
                          nodeChip(n, onOpenNode)
                        );
                      })}
                    </div>
                  ) : (
                    <span className="badge bg-amber-100 text-amber-800">未回应 · 建议立项</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** 举措 ROI：组合汇总与逐项明细（NPV / IRR / 回收期） */
function RoiPanel({ payload, onOpenNode }: Props) {
  const { roi, roiDetails } = payload.views;
  const num = (v: number | null) => (v === null ? '—' : fmt(v));
  const irr = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`);
  return (
    <div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {[
          ['举措数', String(roi.count)],
          ['投入', num(roi.investment)],
          ['年收益', num(roi.annualBenefit)],
          ['年净收益', num(roi.annualNet)],
          ['NPV', num(roi.npv)],
          ['IRR', irr(roi.irr)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-md bg-slate-50 px-2 py-1.5">
            <div className="text-[11px] text-slate-500">{k}</div>
            <div className="text-sm font-semibold tabular-nums text-slate-900">{v}</div>
          </div>
        ))}
      </div>
      <div className="mt-1 text-[11px] text-slate-400">单位：万元{roi.paybackYear !== null ? ` · 组合回收期约 ${roi.paybackYear.toFixed(1)} 年` : ''}</div>
      <div className="overflow-x-auto">
      <table className="mt-2 w-full">
        <thead>
          <tr>
            <th className={th}>举措</th>
            <th className={thN}>视野</th>
            <th className={thN}>投入</th>
            <th className={thN}>年净收益</th>
            <th className={thN}>NPV</th>
            <th className={thN}>IRR</th>
            <th className={thN}>回收期</th>
          </tr>
        </thead>
        <tbody>
          {roiDetails.map((d) => (
            <tr key={d.id} className="cursor-pointer hover:bg-slate-50" onClick={() => onOpenNode(d.id)}>
              <td className={`${td} max-w-[220px] truncate`}>{d.name}</td>
              <td className={tdN}>{d.horizon || '—'}</td>
              <td className={`${tdN} tabular-nums`}>{fmt(d.investment)}</td>
              <td className={`${tdN} tabular-nums`}>{fmt(d.annualNet)}</td>
              <td className={`${tdN} tabular-nums`}>{num(d.npv)}</td>
              <td className={`${tdN} tabular-nums`}>{irr(d.irr)}</td>
              <td className={`${tdN} tabular-nums`}>{d.paybackYear === null ? '—' : `${d.paybackYear.toFixed(1)} 年`}</td>
            </tr>
          ))}
          {!roiDetails.length ? (
            <tr>
              <td className={td} colSpan={7}>
                暂无带 ROI 模型的举措
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
      </div>
    </div>
  );
}

/** 复盘覆盖：每个历史项目的诊断节点是否被其规划中的举措覆盖 */
function CoveragePanel({ payload, onOpenNode }: Props) {
  const { coverage } = payload.views;
  return (
    <div className="space-y-3">
      {coverage.map((c) => (
        <div key={c.engagement.id} className="rounded-md border border-slate-200 p-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-900">
              {c.engagement.name}
              {c.engagement.year ? <span className="ml-1 font-normal text-slate-400">{c.engagement.year}</span> : null}
            </span>
            <span className="ml-auto text-xs tabular-nums text-slate-600">{pct(c.coverage)}</span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded bg-slate-100">
            <div className="h-full bg-emerald-500" style={{ width: pct(c.coverage) }} />
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {c.diagnosis.map(({ id, name, type, covered, by }) => (
              <button
                key={id}
                type="button"
                className={`badge cursor-pointer hover:ring-1 hover:ring-blue-400 ${covered ? TYPE_STYLE[type] ?? 'bg-slate-100 text-slate-700' : 'bg-rose-50 text-rose-700'}`}
                title={covered ? `覆盖举措：${by.map((v) => payload.graph.nodes.find((n) => n.id === v)?.name ?? v).join('、')}` : '未被规划中的举措覆盖'}
                onClick={() => onOpenNode(id)}
              >
                {name}
                {covered ? '' : ' · 未覆盖'}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">彩色 = 已被规划举措下的项目覆盖（直接强化能力 / 建设方案，或经能力、流程、业务对象间接覆盖；悬停查看举措）；红色 = 诊断出但规划未回应。</p>
        </div>
      ))}
    </div>
  );
}

/** 节点 chip：点击定位到图谱 */
function nodeChip(n: Node, onOpenNode: (id: string) => void, cls?: string) {
  return (
    <button key={n.id} type="button" className={`badge cursor-pointer hover:ring-1 hover:ring-blue-400 ${cls ?? TYPE_STYLE[n.type] ?? 'bg-slate-100 text-slate-600'}`} onClick={() => onOpenNode(n.id)} title={n.id}>
      {n.name}
    </button>
  );
}
/** 「标签：chips」一行 */
function nodeRow(label: string, nodes: Node[], onOpenNode: (id: string) => void) {
  return (
    <div className="grid grid-cols-[52px_1fr] items-start gap-2 py-1">
      <span className="pt-0.5 text-[11px] text-slate-500">{label}</span>
      <div className="flex flex-wrap gap-1">{nodes.length ? nodes.map((n) => nodeChip(n, onOpenNode)) : <span className="text-[11px] text-slate-400">—</span>}</div>
    </div>
  );
}

/** 一条价值链环节：数量、完成比例（有则显示进度条）、是否断开 */
function ChainStep({ label, value, ratio, broken }: { label: string; value: string | number; ratio?: number; broken?: boolean }) {
  return (
    <div className={`flex-1 rounded-md border px-2.5 py-2 ${broken ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white'}`}>
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className={`text-lg font-semibold leading-tight tabular-nums ${broken ? 'text-rose-700' : 'text-slate-900'}`}>{value}</div>
      {ratio !== undefined ? (
        <div className="mt-1 h-1.5 w-full overflow-hidden rounded bg-slate-200">
          <div className={`h-full rounded ${broken ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: `${Math.round(ratio * 100)}%` }} />
        </div>
      ) : null}
    </div>
  );
}

/** 价值视图：一张表看完「成效 ← 举措（NPV）→ 项目 → 交付物（已生成的 Artifact 数）」；没有举措回应的成效单独标红 */
function ValuePanel({ payload, onOpenNode }: Props) {
  const { rows, summary } = payload.views.value;
  const deliverablesOf = (i: (typeof rows)[number]['initiatives'][number]) => i.projects.flatMap((p) => p.deliverables);
  const addressedRatio = summary.outcomes ? summary.addressed / summary.outcomes : 1;
  const deliveredRatio = summary.deliverables ? summary.delivered / summary.deliverables : 1;
  const step = (label: string, value: string | number, ratio?: number, broken?: boolean) => <ChainStep key={label} label={label} value={value} ratio={ratio} broken={broken} />;
  const arrow = <div className="hidden items-center text-slate-300 md:flex">→</div>;
  return (
    <div>
      <p className="text-xs text-slate-500">价值链：成效由举措贡献，举措分解为项目，项目产出交付物，交付物在平台项目里生成文件。红色环节就是断开的地方。</p>
      <div className="mt-2 flex flex-col gap-2 md:flex-row md:items-stretch">
        {step('成效', summary.outcomes)}
        {arrow}
        {step('有举措回应', `${summary.addressed} / ${summary.outcomes}`, addressedRatio, summary.addressed < summary.outcomes)}
        {arrow}
        {step('举措', summary.initiatives)}
        {arrow}
        {step('项目', summary.projects)}
        {arrow}
        {step('交付物', summary.deliverables)}
        {arrow}
        {step('已生成文件', `${summary.delivered} / ${summary.deliverables}`, deliveredRatio, summary.delivered < summary.deliverables)}
      </div>
      <div className="overflow-x-auto">
      <table className="mt-3 w-full">
        <thead>
          <tr>
            <th className={th}>成效</th>
            <th className={th}>贡献举措 · NPV（万元）</th>
            <th className={th}>项目</th>
            <th className={th}>交付物</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) =>
            r.initiatives.length
              ? r.initiatives.map((i, k) => (
                  <tr key={i.node.id} className="align-top hover:bg-slate-50">
                    {k === 0 ? (
                      <td rowSpan={r.initiatives.length} className={`${td} w-[170px] bg-slate-50/60 font-medium`}>
                        <button type="button" className="text-left text-emerald-800 hover:underline" onClick={() => onOpenNode(r.outcome.id)}>
                          {r.outcome.name}
                        </button>
                      </td>
                    ) : null}
                    <td className={`${td} w-[280px]`}>
                      {nodeChip(i.node, onOpenNode)}
                      <span className="ml-1 text-[11px] tabular-nums text-slate-500">{i.npv === null ? '未建 ROI 模型' : `NPV ${fmt(i.npv)}`}</span>
                    </td>
                    <td className={`${td} w-[240px]`}>
                      <div className="flex flex-wrap gap-1">{i.projects.length ? i.projects.map((p) => nodeChip(p.node, onOpenNode)) : <span className="text-[11px] text-slate-400">未分解到项目</span>}</div>
                    </td>
                    <td className={td}>
                      <div className="flex flex-wrap gap-1">
                        {(() => {
                          const ds = deliverablesOf(i);
                          return ds.length
                            ? ds.map((d) => (
                                <button key={d.node.id} type="button" className={`badge cursor-pointer hover:ring-1 hover:ring-blue-400 ${d.artifacts ? 'bg-teal-50 text-teal-800' : 'bg-amber-50 text-amber-800'}`} title={d.node.id} onClick={() => onOpenNode(d.node.id)}>
                                  {d.node.name}
                                  {d.artifacts ? ` · ${d.artifacts} 份文件` : ' · 未交付'}
                                </button>
                              ))
                            : <span className="text-[11px] text-slate-400">未定义交付物</span>;
                        })()}
                      </div>
                    </td>
                  </tr>
                ))
              : (
                  <tr key={r.outcome.id} className="bg-rose-50/40">
                    <td className={`${td} font-medium`}>
                      <button type="button" className="text-left text-emerald-800 hover:underline" onClick={() => onOpenNode(r.outcome.id)}>
                        {r.outcome.name}
                      </button>
                      <span className="badge ml-1 bg-rose-100 text-rose-700">未回应</span>
                    </td>
                    <td colSpan={3} className={`${td} text-rose-700`}>
                      尚无举措贡献该成效，价值链在此断开；在「企业图谱」给相关举措加「贡献成效」边即可接上。
                    </td>
                  </tr>
                ),
          )}
        </tbody>
      </table>
      </div>
      <p className="mt-2 text-[11px] text-slate-400">红色行 = 成效没有举措回应；橙色交付物 = 还没有生成文件。</p>
    </div>
  );
}

/** 成效追溯链：每项价值成效的目标、指标、影响它的评估与支撑它的能力（贡献它的举措见价值视图） */
function ChainsPanel({ payload, onOpenNode }: Props) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {payload.views.chains.map((c) => (
        <div key={c.outcome.id} className="rounded-md border border-slate-200 p-2.5">
          <button type="button" className="text-left text-xs font-semibold text-emerald-800 hover:underline" onClick={() => onOpenNode(c.outcome.id)}>
            {c.outcome.name}
          </button>
          <div className="mt-1 divide-y divide-slate-100">
            {nodeRow('目标', c.goals, onOpenNode)}
            {nodeRow('指标', c.indicators, onOpenNode)}
            {nodeRow('评估', c.assessments, onOpenNode)}
            {nodeRow('能力', c.capabilities, onOpenNode)}
          </div>
        </div>
      ))}
    </div>
  );
}

/** 整图校验：违反结构规则的节点 / 边 */
function IssuesPanel({ payload, onOpenNode }: Props) {
  const { issues } = payload;
  if (!issues.length) return <p className="text-xs text-emerald-700">全部结构规则通过，图谱与标准模型一致。</p>;
  return (
    <div className="overflow-x-auto">
    <table className="w-full">
      <thead>
        <tr>
          <th className={th}>节点</th>
          <th className={thN}>规则</th>
          <th className={th}>问题</th>
        </tr>
      </thead>
      <tbody>
        {issues.map((i, idx) => {
          const node = i.nodeId ? payload.graph.nodes.find((n) => n.id === i.nodeId) : undefined;
          return (
            <tr key={idx} className="cursor-pointer hover:bg-slate-50" onClick={() => i.nodeId && onOpenNode(i.nodeId)}>
              <td className={`${td} max-w-[240px] truncate`}>
                {node ? node.name : <span className="font-mono text-[11px]">{i.nodeId ?? i.edgeId ?? '—'}</span>}
                <div className="font-mono text-[10px] text-slate-400">{shortId(i.nodeId ?? i.edgeId ?? '')}</div>
              </td>
              <td className={tdN}>
                <span className="badge bg-amber-100 text-amber-800">{i.rule ?? i.code}</span>
              </td>
              <td className={`${td} max-w-[420px]`}>{i.message}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
    </div>
  );
}

/** 分析区块按「先解决什么 → 值不值、做到哪 → 复盘与校验」分三组；每组标题旁写明这一组回答的问题，末尾写明结果怎么用 */
function Section({ title, question, use, anchor, children }: { title: string; question: string; use: string; anchor: string; children: ReactNode }) {
  return (
    <section id={anchor} className="scroll-mt-24">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        <span className="text-xs text-slate-500">{question}</span>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">{children}</div>
      <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
        <span className="font-semibold text-slate-700">结果怎么用：</span>
        {use}
      </p>
    </section>
  );
}

export function AnalysisTab({ payload, onOpenNode }: Props) {
  return (
    <div className="min-w-0 space-y-5">
      <p className="text-xs leading-relaxed text-slate-600">
        <span className="font-semibold text-slate-800">分析主线：</span>评估指出能力差距 → 按影响面 × 难度决定先做什么、立什么项 → 沿「成效 ← 举措 → 项目 → 交付物」核对价值链与 ROI → 复盘历史项目覆盖并校验整图。
      </p>
      <Section
        anchor="a-priority"
        title="一、先解决什么"
        question="评估发现的问题按影响面与解决难度分档：先做、立项、顺带还是暂缓。"
        use="速赢 / 重点攻关的评估进入项目规划：在「项目」中新建或选择现有项目，让举措下的项目「强化」对应的差距能力，回应会显示在明细表的「回应情况」中；顺手做的随相关工作顺带完成，暂缓的只跟踪。"
      >
        <Card title="优先级矩阵 → 四档行动" sub="气泡位置 = 影响面 × 难度，大小 = 需补齐的能力数；点气泡看评估，看四档决定怎么做。" className="xl:col-span-2">
          <AssessmentPanel payload={payload} onOpenNode={onOpenNode} />
        </Card>
      </Section>
      <Section
        anchor="a-value"
        title="二、值不值、做到哪"
        question="成效由举措贡献、举措分解为项目、项目产出交付物：看每条价值链在哪里断开，以及举措的投入回报。"
        use="断开的价值链（没有举措贡献的成效、没有分解出项目的举措）就是需要补的规划；ROI 为负或没建 ROI 模型的举措，先补投入与收益再决定是否立项。"
      >
        <Card title="价值视图" sub="顶部是整条价值链各环节的数量与完成比例，下方逐条列出成效到交付物。" className="xl:col-span-2">
          <ValuePanel payload={payload} onOpenNode={onOpenNode} />
        </Card>
        <Card title="举措 ROI" sub="按各举措的 ROI 模型（投入、运营成本、年限、折现率与收益归因）计算 NPV、IRR 与回收期。">
          <RoiPanel payload={payload} onOpenNode={onOpenNode} />
        </Card>
        <Card title="成效追溯链" sub="每项价值成效的目标、指标、影响它的评估与支撑它的能力；贡献它的举措见上方价值视图。">
          <ChainsPanel payload={payload} onOpenNode={onOpenNode} />
        </Card>
      </Section>
      <Section
        anchor="a-check"
        title="三、复盘与校验"
        question="过去的咨询诊断是否被规划回应；整图是否符合本体规则。"
        use="没被回应的诊断项纳入下一期规划；校验问题到「企业图谱」中打开对应节点，补齐关系或属性后自动消除。"
      >
        <Card title="历史项目复盘覆盖" sub="历史咨询项目诊断出的节点，是否被该项目规划中的举措（强化能力 / 建设方案）回应。">
          <CoveragePanel payload={payload} onOpenNode={onOpenNode} />
        </Card>
        <Card title="本体校验" sub={`整图按标准模型的结构规则校验，当前 ${payload.issues.length} 个问题；点击定位到节点。`}>
          <IssuesPanel payload={payload} onOpenNode={onOpenNode} />
        </Card>
      </Section>
    </div>
  );
}

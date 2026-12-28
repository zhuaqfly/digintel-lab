'use client';

// 成熟度评估区块（企业转型总览页第一节）：先说明用途与联动（评估 → 分析 → 项目），再按模型展示；主模型（schema 中第一个带维度的模型）在前，按维度汇总已评估能力的现状 / 目标并画雷达；
// 其它带维度的模型（如 DCMM 数据管理能力成熟度）作为辅助视图排在后面；不分维度的通用模型只列能力清单。点击能力 chip 定位到图谱中的节点
import type { ReactNode } from 'react';
import type { MaturityModelDef, Payload } from './types';

interface Props {
  payload: Payload;
  onOpenNode: (id: string) => void;
}

const th = 'border-b border-slate-200 py-1.5 pr-3 text-left text-[11px] font-semibold text-slate-500';
const td = 'border-b border-slate-100 py-1.5 pr-3 text-xs text-slate-700';
// 短字段（维度名、分数、等级）不折行，列宽收缩到内容宽度，把剩余宽度让给能力 chip 列
const thN = `${th} w-px whitespace-nowrap`;
const tdN = `${td} whitespace-nowrap`;

function Card({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <section className="card p-4">
      <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      {sub ? <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{sub}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** 用途与联动：成熟度评估（给能力打分）→ 分析（差距分档排优先级）→ 项目（举措 / 咨询项目回应差距） */
function PurposeCard({ primary, payload }: { primary: MaturityModelDef; payload: Payload }) {
  const assessed = payload.graph.nodes.filter((n) => n.maturity?.model === primary.key && n.enterpriseId === payload.enterprise.id).length;
  const steps = [
    ['① 评估：给能力打分', `按「${primary.name}」的 ${primary.dimensions!.length} 个维度给本企业的业务能力评现状 / 目标等级（L1–L5）：在「企业图谱」打开能力节点，在成熟度区块填写。本页按维度汇总，已有 ${assessed} 个能力参与评估。`, '回答：短板在哪个维度、离目标差多少'],
    ['② 分析：差距进入优先级', '评估节点通过「指出能力差距」连到能力；「优先级分析」再按影响面 × 难度给评估分档，决定先做什么、立什么项。', '回答：先补哪些能力'],
    ['③ 项目：差距被举措和项目回应', '举措分解为项目，项目「强化」差距能力；咨询项目在平台「项目」中创建后自动同步为咨询项目节点，其评估结论也按本模型的维度提取并生成交付物。', '回答：谁在做、做到哪'],
  ] as const;
  return (
    <section className="card p-4">
      <h2 className="text-sm font-semibold text-slate-900">成熟度评估有什么用</h2>
      <ol className="mt-3 grid gap-2 md:grid-cols-3">
        {steps.map(([t, s, q]) => (
          <li key={t} className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="text-xs font-semibold text-slate-900">{t}</div>
            <div className="mt-0.5 text-[11px] leading-relaxed text-slate-700">{s}</div>
            <div className="mt-1 text-[11px] text-slate-500">{q}</div>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-1 text-[11px] text-slate-600">
        <span className="mr-1 text-slate-500">等级：</span>
        {primary.levels.map((l) => (
          <span key={l.level} className="badge bg-white text-slate-700" title={l.description}>
            L{l.level} {l.name}
          </span>
        ))}
      </div>
    </section>
  );
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 0);

/** 总览 KPI：主模型综合现状（各维度等权，与主模型面板一致）、等级与参与评估的能力 / 维度数 */
export function maturitySummary(payload: Payload) {
  const primary = payload.schema.maturityModels.find((m) => m.dimensions?.length);
  if (!primary) return null;
  const nodes = payload.graph.nodes.filter((n) => n.maturity?.model === primary.key && n.enterpriseId === payload.enterprise.id);
  const dims = primary.dimensions!.map((d) => nodes.filter((n) => n.maturity!.dimension === d.key)).filter((ns) => ns.length);
  const current = mean(dims.map((ns) => mean(ns.map((n) => n.maturity!.current))));
  return { model: primary, current, level: levelName(primary, current), assessed: nodes.length, dimensions: `${dims.length} / ${primary.dimensions!.length}` };
}

/** 分数 → 等级名称（向下取整到 1–5 级；2.4 分记为 L2） */
function levelName(model: MaturityModelDef, score: number) {
  const lv = model.levels.find((l) => l.level === Math.max(1, Math.min(5, Math.floor(score))));
  return lv ? `L${lv.level} ${lv.name}` : score.toFixed(1);
}

/** 某个成熟度模型：各维度已评估能力的现状 / 目标均值（等权）、雷达与能力清单 */
function ModelPanel({ model, payload, onOpenNode, primary }: { model: MaturityModelDef; payload: Payload; onOpenNode: (id: string) => void; primary: boolean }) {
  const dims = model.dimensions ?? [];
  const rows = dims.map((dim) => {
    // 只统计本企业自己的能力，参考库里的模板能力不算入评估
    const nodes = payload.graph.nodes.filter((n) => n.maturity?.model === model.key && n.maturity.dimension === dim.key && n.enterpriseId === payload.enterprise.id);
    const current = mean(nodes.map((n) => n.maturity!.current));
    const target = mean(nodes.map((n) => n.maturity!.target ?? n.maturity!.current));
    // 指出该维度能力差距的评估，以及回应这些差距的举措（评估直接影响的举措，或旗下项目「强化」了这些能力的举措）
    const capIds = new Set(nodes.map((n) => n.id));
    const assessments = payload.graph.nodes.filter((n) => n.type === 'assessment' && payload.graph.edges.some((e) => e.type === 'identifies_gap' && e.fromId === n.id && capIds.has(e.toId)));
    const assessmentIds = new Set(assessments.map((a) => a.id));
    const projectIds = new Set(payload.graph.edges.filter((e) => e.type === 'strengthens' && capIds.has(e.toId)).map((e) => e.fromId));
    const responses = payload.graph.nodes.filter(
      (n) =>
        n.type === 'initiative' &&
        payload.graph.edges.some((e) => (e.type === 'decomposes' && e.fromId === n.id && projectIds.has(e.toId)) || (e.type === 'affects' && e.toId === n.id && assessmentIds.has(e.fromId))),
    );
    // 咨询项目对话中提取的维度评估（attrs.kind = maturity），作为与能力均值对照的「咨询诊断」分
    const diagnosed = payload.graph.nodes.filter((n) => n.type === 'assessment' && n.enterpriseId === payload.enterprise.id && n.attrs?.source === 'project-assessment' && n.attrs?.dimension === dim.name);
    return { dim, nodes, current, target, assessments, responses, diagnosed };
  });
  const assessed = rows.filter((r) => r.nodes.length);
  const overall = { current: mean(assessed.map((r) => r.current)), target: mean(assessed.map((r) => r.target)) };
  const unassessed = rows.filter((r) => !r.nodes.length).map((r) => r.dim.name);
  const weakest = assessed.length ? assessed.reduce((a, b) => (b.current < a.current ? b : a)) : null;
  const strongest = assessed.length ? assessed.reduce((a, b) => (b.current > a.current ? b : a)) : null;
  const hasDiagnosis = rows.some((r) => r.diagnosed.length);
  const diagScore = (r: (typeof rows)[number]) => mean(r.diagnosed.map((n) => Number(n.attrs?.score) || 0));

  if (!assessed.length) {
    return (
      <div>
        <p className="text-xs text-slate-500">
          尚无能力按「{model.name}」评估。在「企业图谱」中打开一个能力节点，在成熟度区块选择该模型、填写维度与现状 / 目标等级后，这里会按维度汇总。
        </p>
        <div className="mt-2 flex flex-wrap gap-1">
          {dims.map((d) => (
            <span key={d.key} className="badge bg-slate-100 text-slate-600">
              {d.name}
            </span>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-[360px_minmax(0,1fr)]">
      <div className="min-w-0">
        {assessed.length >= 3 ? <Radar title={`${model.name}雷达`} rows={assessed.map((r) => ({ key: r.dim.key, name: r.dim.name, current: r.current, target: r.target, diagnosed: r.diagnosed.length ? diagScore(r) : null }))} /> : null}
        <div className="mt-1 grid grid-cols-2 gap-2">
          <div className="rounded-md bg-slate-50 px-2 py-1.5">
            <div className="text-[11px] text-slate-500">综合现状</div>
            <div className="text-sm font-semibold tabular-nums text-slate-900">
              {overall.current.toFixed(1)} <span className="text-[11px] font-normal text-slate-500">{levelName(model, overall.current)}</span>
            </div>
          </div>
          <div className="rounded-md bg-slate-50 px-2 py-1.5">
            <div className="text-[11px] text-slate-500">综合目标</div>
            <div className="text-sm font-semibold tabular-nums text-slate-900">
              {overall.target.toFixed(1)} <span className="text-[11px] font-normal text-slate-500">{levelName(model, overall.target)}</span>
            </div>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-600">
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-4 bg-sky-500/70" />
            现状均值
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-0 w-4 border-t-2 border-dashed border-emerald-500" />
            目标均值
          </span>
          <span className="text-slate-400">{assessed.reduce((s, r) => s + r.nodes.length, 0)} 个能力参与评估</span>
          {hasDiagnosis ? (
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-4 border-t-2 border-dashed border-amber-500" />
              咨询诊断（项目对话提取）
            </span>
          ) : null}
        </div>
        {primary && weakest ? (
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
            最短板：<span className="text-slate-700">{weakest.dim.name}</span> {weakest.current.toFixed(1)} 分
            {strongest && strongest !== weakest ? (
              <>
                ；相对最好：<span className="text-slate-700">{strongest.dim.name}</span> {strongest.current.toFixed(1)} 分
              </>
            ) : null}
            。各维度等权平均。
          </p>
        ) : null}
      </div>
      <div className="min-w-0">
        <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className={thN}>维度</th>
              <th className={thN}>现状</th>
              <th className={thN}>目标</th>
              {hasDiagnosis ? <th className={thN}>咨询诊断</th> : null}
              <th className={th}>已评估能力（现状 → 目标）</th>
              <th className={th}>差距评估 → 回应举措</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.dim.key} className={row.nodes.length ? '' : 'text-slate-400'}>
                <td className={`${tdN} font-medium`}>{row.dim.name}</td>
                <td className={`${tdN} tabular-nums`}>{row.nodes.length ? `${row.current.toFixed(1)}（${levelName(model, row.current)}）` : '未评估'}</td>
                <td className={`${tdN} tabular-nums`}>{row.nodes.length ? `${row.target.toFixed(1)}（${levelName(model, row.target)}）` : '—'}</td>
                {hasDiagnosis ? (
                  <td className={`${tdN} tabular-nums`}>
                    {row.diagnosed.length ? (
                      <>
                        <span className="font-medium text-amber-700">{diagScore(row).toFixed(1)}</span>
                        <span className="ml-1 text-[11px] text-slate-400">
                          （{levelName(model, diagScore(row))}
                          {row.nodes.length ? `，${diagScore(row) >= row.current ? '高于' : '低于'}能力均值` : ''}）
                        </span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                ) : null}
                <td className={td}>
                  <div className="flex flex-wrap gap-1">
                    {row.nodes.map((n2) => (
                      <button key={n2.id} type="button" className="badge cursor-pointer bg-slate-100 text-slate-700 hover:ring-1 hover:ring-blue-400" onClick={() => onOpenNode(n2.id)} title={n2.id}>
                        {n2.name} {n2.maturity!.current}
                        {n2.maturity!.target ? `→${n2.maturity!.target}` : ''}
                      </button>
                    ))}
                    {!row.nodes.length ? <span>在能力节点上按该模型评估后纳入</span> : null}
                  </div>
                </td>
                <td className={td}>
                  <div className="flex flex-wrap items-center gap-1">
                    {row.assessments.map((a) =>
                      typeof a.attrs?.platformProjectId === 'string' ? (
                        <a key={a.id} href={`/projects/${a.attrs.platformProjectId}`} className="badge bg-violet-100 text-violet-800 hover:ring-1 hover:ring-blue-400" title={`${a.id}（来自咨询项目对话，点击打开项目）`}>
                          项目评估 · {a.name}
                        </a>
                      ) : (
                        <button key={a.id} type="button" className="badge cursor-pointer bg-amber-50 text-amber-800 hover:ring-1 hover:ring-blue-400" onClick={() => onOpenNode(a.id)} title={a.id}>
                          评估 · {a.name}
                        </button>
                      ),
                    )}
                    {row.responses.map((r) => (
                      <button key={r.id} type="button" className="badge cursor-pointer bg-blue-50 text-blue-800 hover:ring-1 hover:ring-blue-400" onClick={() => onOpenNode(r.id)} title={r.id}>
                        举措 · {r.name}
                      </button>
                    ))}
                    {!row.assessments.length ? <span>暂无评估指出该维度的差距</span> : null}
                    {row.assessments.length && !row.responses.length ? <span className="text-amber-700">未回应</span> : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        {unassessed.length ? <p className="mt-2 text-[11px] text-amber-700">未评估的维度：{unassessed.join('、')}。</p> : null}
      </div>
    </div>
  );
}

/** 长维度名在「与」处折成两行，保证标签完整落在雷达画布内 */
export function splitLabel(name: string): string[] {
  const i = name.indexOf('与');
  return name.length > 5 && i > 0 && i < name.length - 1 ? [name.slice(0, i), name.slice(i)] : [name];
}

export interface RadarRow {
  key: string;
  name: string;
  current: number;
  target: number;
  /** 咨询项目对话提取的维度评估分（没有则为空） */
  diagnosed?: number | null;
}

/** 雷达图：画布左右预留标签宽度，维度名最多两行并附现状分；现状实心、目标虚线、咨询诊断点线 */
export function Radar({ title, rows }: { title: string; rows: RadarRow[] }) {
  const W = 380;
  const H = 330;
  const cx = W / 2;
  const cy = H / 2;
  const r = 104;
  const lh = 12;
  const at = (level: number, i: number) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / rows.length;
    return [cx + (r * level * Math.cos(a)) / 5, cy + (r * level * Math.sin(a)) / 5] as const;
  };
  const poly = (pick: 'current' | 'target') => rows.map((row, i) => at(row[pick], i).join(',')).join(' ');
  const diag = rows.map((row) => row.diagnosed ?? null);
  const hasDiag = diag.some((v) => v != null);
  const fullDiag = hasDiag && diag.every((v) => v != null);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={title}>
      {[1, 2, 3, 4, 5].map((lv) => (
        <polygon key={lv} points={rows.map((_, i) => at(lv, i).join(',')).join(' ')} fill="none" stroke="#e2e8f0" />
      ))}
      {rows.map((row, i) => {
        const [x, y] = at(5, i);
        return <line key={row.key} x1={cx} y1={cy} x2={x} y2={y} stroke="#e2e8f0" />;
      })}
      {/* 刻度放在顶部轴与顺时针下一轴的角平分线上，避免与顶部维度标签相撞 */}
      {[1, 2, 3, 4, 5].map((lv) => {
        const la = -Math.PI / 2 + Math.PI / rows.length;
        return (
          <text key={lv} x={cx + ((r * lv) / 5) * Math.cos(la) + 3} y={cy + ((r * lv) / 5) * Math.sin(la) + 3} fontSize={8} fill="#94a3b8">
            L{lv}
          </text>
        );
      })}
      <polygon points={poly('target')} fill="none" stroke="#10b981" strokeWidth={1.5} strokeDasharray="4 3" />
      <polygon points={poly('current')} fill="#0ea5e9" fillOpacity={0.18} stroke="#0ea5e9" strokeWidth={1.5} />
      {hasDiag ? (
        <>
          {fullDiag ? <polygon points={rows.map((row, i) => at(row.diagnosed!, i).join(',')).join(' ')} fill="none" stroke="#f59e0b" strokeWidth={1.5} strokeDasharray="2 3" /> : null}
          {rows.map((row, i) => (row.diagnosed == null ? null : <circle key={row.key} cx={at(row.diagnosed, i)[0]} cy={at(row.diagnosed, i)[1]} r={3} fill="#fff" stroke="#f59e0b" strokeWidth={2} />))}
        </>
      ) : null}
      {rows.map((row, i) => {
        const [x, y] = at(row.current, i);
        return <circle key={row.key} cx={x} cy={y} r={2.5} fill="#0ea5e9" />;
      })}
      {rows.map((row, i) => {
        const [x, y] = at(5.45, i);
        const anchor = Math.abs(x - cx) < 12 ? 'middle' : x > cx ? 'start' : 'end';
        const lines = [...splitLabel(row.name), row.current.toFixed(1)];
        const y0 = y - ((lines.length - 1) * lh) / 2 + 4;
        return (
          <text key={row.key} x={x} y={y0} fontSize={11} textAnchor={anchor} fill="#475569">
            {lines.map((l, j) => (
              <tspan key={j} x={x} dy={j === 0 ? 0 : lh} fontSize={j === lines.length - 1 ? 10 : 11} fontWeight={j === lines.length - 1 ? 600 : 400} fill={j === lines.length - 1 ? '#0ea5e9' : '#475569'}>
                {l}
              </tspan>
            ))}
          </text>
        );
      })}
    </svg>
  );
}

/** 不分维度的通用模型：只列已评估能力 */
function GenericPanel({ model, payload, onOpenNode }: { model: MaturityModelDef; payload: Payload; onOpenNode: (id: string) => void }) {
  const nodes = payload.graph.nodes.filter((n) => n.maturity?.model === model.key && n.enterpriseId === payload.enterprise.id);
  if (!nodes.length) return <p className="text-xs text-slate-400">没有能力按该模型评估。</p>;
  return (
    <div className="flex flex-wrap gap-1">
      {nodes.map((n) => (
        <button key={n.id} type="button" className="badge cursor-pointer bg-slate-100 text-slate-700 hover:ring-1 hover:ring-blue-400" onClick={() => onOpenNode(n.id)} title={n.id}>
          {n.name} {n.maturity!.current}
          {n.maturity!.target ? `→${n.maturity!.target}` : ''}
        </button>
      ))}
    </div>
  );
}

export function MaturityTab({ payload, onOpenNode }: Props) {
  const withDims = payload.schema.maturityModels.filter((m) => m.dimensions?.length);
  const generic = payload.schema.maturityModels.filter((m) => !m.dimensions?.length);
  const [primary, ...auxiliary] = withDims;
  if (!primary) return <p className="text-sm text-slate-500">模式中没有带维度的成熟度模型。</p>;
  return (
    <div className="space-y-4">
      <PurposeCard primary={primary} payload={payload} />
      <Card
        title={`主模型：${primary.name}`}
        sub={`${primary.description ?? ''}${primary.source ? ` 模型来源：${primary.source}。` : ''}按 ${primary.dimensions!.length} 个维度汇总已评估能力的现状 / 目标等级（L1–L5），用于判断转型短板在哪个维度；其它模型作为辅助视图列在后面。`}
      >
        <ModelPanel model={primary} payload={payload} onOpenNode={onOpenNode} primary />
      </Card>
      {auxiliary.map((m) => (
        <Card key={m.key} title={`辅助模型：${m.name}`} sub={`${m.description ?? ''}只评估特定类别的能力（如数据管理能力），作为主模型某一方面（如数据要素）的细化依据。`}>
          <ModelPanel model={m} payload={payload} onOpenNode={onOpenNode} primary={false} />
        </Card>
      ))}
      {generic
        .filter((m) => payload.graph.nodes.some((n) => n.maturity?.model === m.key && n.enterpriseId === payload.enterprise.id))
        .map((m) => (
          <Card key={m.key} title={`其它评估：${m.name}`} sub="不分维度的通用等级，仅作个别能力的补充记录。">
            <GenericPanel model={m} payload={payload} onOpenNode={onOpenNode} />
          </Card>
        ))}
    </div>
  );
}

// 结论看板：雷达图 + 维度评分表（确认 / 修正 / 证据增删 / 从对话提取 / 手动新增）
import { useState } from 'react';
import { RadarChart } from '@/components/RadarChart';
import type { MaturityComparison } from '@/lib/maturity';

export interface EvidenceRow {
  id: string;
  kind: string;
  ref: string;
  snippet: string;
}
export interface AssessmentRow {
  id: string;
  dimension: string;
  score: number;
  level: string;
  note: string | null;
  status: 'draft' | 'confirmed';
  revisionReason: string | null;
  stageKey: string | null;
  evidence: EvidenceRow[];
  /** 影响的企业成效名称（企业图谱 outcome 节点名） */
  outcomes?: string[];
}

/** 通用五级（项目未关联企业时使用），与平台主成熟度模型的等级名称一致 */
const LEVEL_NAMES = ['起步级', '连接级', '数据驱动级', '智能协同级', '生态智能级'];
const levelOf = (score: number, levelNames: readonly string[] = LEVEL_NAMES) => `L${Math.min(5, Math.max(1, Math.round(score)))} ${levelNames[Math.min(5, Math.max(1, Math.round(score))) - 1]}`;
const EVIDENCE_KIND: Record<string, string> = { message: '对话', document: '资料', manual: '人工' };

/** 项目关联企业时的成熟度模型（企业主成熟度模型的维度与等级名称），手动新增 / 修正时沿用 */
export interface AssessmentMaturity {
  dimensions: string[];
  levelNames: string[];
}

interface Props {
  projectId: string;
  conversationId: string;
  canContribute: boolean;
  rows: AssessmentRow[];
  maturity?: AssessmentMaturity | null;
  /** 成熟度基线（调研阶段）与最近复评结果 */
  comparison?: MaturityComparison | null;
  onChanged: () => void;
  onError: (message: string) => void;
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? `请求失败 ${res.status}`);
  return data as T;
}

const post = (url: string, body: unknown, method = 'POST') => api(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export function AssessmentPanel({ projectId, conversationId, canContribute, rows, maturity, comparison, onChanged, onError }: Props) {
  const [extracting, setExtracting] = useState(false);
  const [reassessing, setReassessing] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ score: 3, level: levelOf(3, maturity?.levelNames), note: '', reason: '' });
  const [adding, setAdding] = useState(false);
  const [newDim, setNewDim] = useState({ dimension: '', score: 3 });
  const [evidenceText, setEvidenceText] = useState<Record<string, string>>({});
  const [info, setInfo] = useState('');

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : '操作失败');
    }
  };

  const startEdit = (row: AssessmentRow) => {
    setEditing(row.id);
    setForm({ score: row.score, level: row.level, note: row.note ?? '', reason: '' });
  };

  const submitEdit = (row: AssessmentRow) =>
    run(async () => {
      if (row.status === 'confirmed' && !form.reason.trim()) throw new Error('修正已确认的结论必须填写原因');
      await post(`/api/assessments/${row.id}`, { score: form.score, level: form.level, note: form.note || null, revisionReason: form.reason || undefined }, 'PATCH');
      setEditing(null);
    });

  const submitAdd = () =>
    run(async () => {
      if (!newDim.dimension.trim()) throw new Error('请输入维度名称');
      await post(`/api/projects/${projectId}/assessments`, { dimension: newDim.dimension.trim(), score: newDim.score, level: levelOf(newDim.score, maturity?.levelNames) });
      setNewDim({ dimension: '', score: 3 });
      setAdding(false);
    });

  const extract = () =>
    run(async () => {
      if (!conversationId) throw new Error('请先选择一个对话');
      setExtracting(true);
      try {
        const d = await api<{ extracted: number; dropped?: number }>(`/api/projects/${projectId}/assessments/extract`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId }),
        });
        setInfo(d.extracted ? `已从对话提取 ${d.extracted} 个维度${d.dropped ? `，${d.dropped} 条无法归入模型维度已忽略` : ''}` : `对话中未识别到评分结论${d.dropped ? `（${d.dropped} 条无法归入模型维度）` : ''}`);
      } finally {
        setExtracting(false);
      }
    });

  /** 落地后复评：从当前对话重新提取评分，与调研阶段基线逐维对比 */
  const reassess = () =>
    run(async () => {
      if (!conversationId) throw new Error('请先选择一个对话');
      setReassessing(true);
      try {
        const d = await api<{ current: NonNullable<MaturityComparison['current']> }>(`/api/projects/${projectId}/maturity/reassess`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId }),
        });
        setInfo(comparison?.baseline ? `复评完成：综合均分 ${comparison.baseline.average} → ${d.current.average}（${fmtDelta(d.current.delta)}）` : `复评完成：已记录 ${d.current.rows.length} 个维度，并把原有结论记为基线`);
      } finally {
        setReassessing(false);
      }
    });

  const baseline = comparison?.baseline ?? null;
  const current = comparison?.current ?? null;
  const showCompare = !!baseline;
  const fmtDelta = (d: number) => (d >= 0 ? `+${d}` : `${d}`);
  const fmtDate = (iso: string) => iso.slice(0, 10);

  const addEvidence = (row: AssessmentRow) =>
    run(async () => {
      const snippet = (evidenceText[row.id] ?? '').trim();
      if (!snippet) throw new Error('请输入证据内容');
      await post(`/api/assessments/${row.id}/evidence`, { kind: 'manual', snippet });
      setEvidenceText((m) => ({ ...m, [row.id]: '' }));
    });

  const cell = 'px-1 py-1 text-left align-top';

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-700">维度评分</span>
        <div className="flex items-center gap-1">
          {rows.length ? <a className="btn btn-ghost text-xs" href={`/api/projects/${projectId}/assessments/export?format=xlsx`}>导出 Excel</a> : null}
          <button type="button" className="btn btn-ghost text-xs" onClick={() => void extract()} disabled={!canContribute || extracting || !conversationId} title="每次对话回复后会自动提取；此处可对当前对话手动重新提取">
            {extracting ? '提取中…' : '重新提取'}
          </button>
          <button type="button" className="btn btn-ghost text-xs" onClick={() => void reassess()} disabled={!canContribute || reassessing || !conversationId} title="落地后复评：从当前对话重新提取各维度评分，与调研阶段记录的基线对比成熟度变化">
            {reassessing ? '复评中…' : '复评'}
          </button>
        </div>
      </div>
      <p className="text-[11px] leading-relaxed text-slate-500">每次对话回复后自动从对话提取评分（已确认的结论不会被覆盖），并同步为企业图谱中的评估节点，进入「成熟度评估」与「分析」页签。</p>
      <p className="text-[11px] leading-relaxed text-slate-500">
        {baseline ? (
          <>
            成熟度基线（调研阶段 {fmtDate(baseline.capturedAt)}）综合均分 {baseline.average}
            {current ? (
              <>
                {' '}→ 最近复评（{fmtDate(current.capturedAt)}）{current.average}，{current.delta === 0 ? '持平' : `${current.delta > 0 ? '提升' : '下降'} ${Math.abs(current.delta)}`}
              </>
            ) : (
              '；落地后点「复评」从对话重新提取评分并对比'
            )}
          </>
        ) : (
          '调研阶段完成时自动把当时的评估结论记为成熟度基线；落地后点「复评」从对话重新提取评分并对比变化'
        )}
      </p>
      <RadarChart items={rows.map((r) => ({ label: r.dimension, value: r.score }))} />
      {info ? <p className="text-[11px] text-slate-500">{info}</p> : null}

      <table className="w-full text-xs">
        <thead>
          <tr className="text-slate-500">
            <th className={cell}>维度</th>
            <th className={cell}>分数</th>
            <th className={cell}>等级</th>
            {showCompare ? (
              <>
                <th className={cell}>基线</th>
                <th className={cell}>变化</th>
              </>
            ) : null}
            <th className={cell}>状态</th>
            <th className={cell}></th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={showCompare ? 7 : 5} className="py-2 text-center text-slate-400">
                暂无评估结论
              </td>
            </tr>
          ) : null}
          {rows.map((row) => {
            const confirmed = row.status === 'confirmed';
            const isEditing = editing === row.id;
            return (
              <tr key={row.id} className="border-t border-slate-100">
                {isEditing ? (
                  <td colSpan={showCompare ? 7 : 5} className="py-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-1">
                        <span className="font-medium text-slate-800">{row.dimension}</span>
                      </div>
                      <label className="block text-[11px] text-slate-500">
                        分数
                        <input type="number" min={1} max={5} step={0.5} className="input ml-1 w-20 px-1 py-0.5 text-xs" value={form.score} onChange={(e) => { const s = Number(e.target.value); setForm((f) => ({ ...f, score: s, level: levelOf(s, maturity?.levelNames) })); }} />
                      </label>
                      <input className="input w-full px-1 py-0.5 text-xs" value={form.level} onChange={(e) => setForm((f) => ({ ...f, level: e.target.value }))} />
                      <input className="input w-full px-1 py-0.5 text-xs" placeholder="一句话结论" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
                      <input className="input w-full px-1 py-0.5 text-xs" placeholder={confirmed ? '修正原因（必填）' : '修正原因（可选）'} value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
                      <div className="flex gap-2">
                        <button type="button" className="btn btn-primary text-xs" onClick={() => void submitEdit(row)} disabled={!canContribute}>保存</button>
                        <button type="button" className="btn btn-ghost text-xs" onClick={() => setEditing(null)}>取消</button>
                      </div>
                    </div>
                  </td>
                ) : (
                  <>
                    <td className={`${cell} font-medium text-slate-800`}>
                      {row.dimension}
                      {row.note ? <div className="mt-0.5 text-[11px] font-normal text-slate-500">{row.note}</div> : null}
                      {row.outcomes?.length ? (
                        <div className="mt-0.5 text-[11px] font-normal text-slate-500">
                          影响成效：
                          {row.outcomes.map((o) => (
                            <span key={o} className="badge mr-1 bg-slate-100 font-normal text-slate-600">{o}</span>
                          ))}
                        </div>
                      ) : (
                        <div className="mt-0.5 text-[11px] font-normal text-amber-700">尚未关联成效 · 在对话中说明该差距影响哪些成效后自动关联</div>
                      )}
                      {confirmed && row.revisionReason ? <div className="mt-0.5 text-[11px] font-normal text-amber-700">修正：{row.revisionReason}</div> : null}
                    </td>
                    <td className={`${cell} whitespace-nowrap`}>{row.score}</td>
                    <td className={`${cell} whitespace-nowrap`}>{row.level}</td>
                    {showCompare ? (
                      <>
                        <td className={`${cell} whitespace-nowrap text-slate-500`}>{baseline?.rows.find((b) => b.dimension === row.dimension)?.score ?? '—'}</td>
                        <td className={`${cell} whitespace-nowrap`}>
                          {(() => {
                            const cur = current?.rows.find((c) => c.dimension === row.dimension);
                            if (!cur) return <span className="text-slate-400">—</span>;
                            if (cur.delta === undefined) return <span className="text-slate-400">复评 {cur.score}</span>;
                            return (
                              <span className={cur.delta > 0 ? 'text-emerald-700' : cur.delta < 0 ? 'text-rose-700' : 'text-slate-500'}>
                                {cur.score}（{fmtDelta(cur.delta)}）
                              </span>
                            );
                          })()}
                        </td>
                      </>
                    ) : null}
                    <td className={`${cell} whitespace-nowrap`}>
                      <span className={`badge ${confirmed ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-50 text-amber-700'}`}>{confirmed ? '已确认' : '草稿'}</span>
                    </td>
                    <td className={`${cell} space-y-1 whitespace-nowrap`}>
                      {canContribute ? (
                        <>
                          {confirmed ? null : <button type="button" className="btn btn-ghost px-1 text-xs" onClick={() => void run(() => post(`/api/assessments/${row.id}`, { status: 'confirmed' }, 'PATCH'))}>确认</button>}
                          <button type="button" className="btn btn-ghost px-1 text-xs" onClick={() => startEdit(row)}>修正</button>
                        </>
                      ) : null}
                    </td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>

      {canContribute ? (
        adding ? (
          <div className="space-y-1">
            <input className="input w-full px-1 py-0.5 text-xs" list={maturity ? 'maturity-dimensions' : undefined} placeholder={maturity ? '维度名称（可直接选择主模型维度）' : '维度名称'} value={newDim.dimension} onChange={(e) => setNewDim((d) => ({ ...d, dimension: e.target.value }))} />
            {maturity ? (
              <datalist id="maturity-dimensions">
                {maturity.dimensions.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            ) : null}
            <div className="flex items-center gap-1">
              <input type="number" min={1} max={5} step={0.5} className="input w-20 px-1 py-0.5 text-xs" value={newDim.score} onChange={(e) => setNewDim((d) => ({ ...d, score: Number(e.target.value) }))} />
              <span className="text-[11px] text-slate-500">{levelOf(newDim.score)}</span>
              <button type="button" className="btn btn-primary text-xs" onClick={() => void submitAdd()}>添加</button>
              <button type="button" className="btn btn-ghost text-xs" onClick={() => setAdding(false)}>取消</button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn btn-ghost w-full text-xs" onClick={() => setAdding(true)}>+ 新增维度</button>
        )
      ) : null}

      {rows.length ? (
        <div>
          <div className="mb-1 text-xs font-medium text-slate-700">证据</div>
          <ul className="space-y-2">
            {rows.map((row) => (
              <li key={`ev-${row.id}`} className="text-xs">
                <details open={row.evidence.length === 0}>
                  <summary className="cursor-pointer text-slate-700">
                    {row.dimension} <span className="text-slate-400">（{row.evidence.length}）</span>
                  </summary>
                  <ul className="mt-1 space-y-1">
                    {row.evidence.map((e) => (
                      <li key={e.id} className="flex items-start gap-1 text-slate-600">
                        <span className="badge shrink-0 bg-slate-100 text-slate-600">{EVIDENCE_KIND[e.kind] ?? e.kind}</span>
                        <span className="flex-1">{e.snippet}</span>
                        {canContribute ? (
                          <button type="button" className="text-slate-400 hover:text-red-600" title="删除证据" onClick={() => void run(() => api(`/api/evidence/${e.id}`, { method: 'DELETE' }))}>×</button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {canContribute ? (
                    <div className="mt-1 flex gap-1">
                      <input className="input flex-1 px-1 py-0.5 text-xs" placeholder="补充证据…" value={evidenceText[row.id] ?? ''} onChange={(e) => setEvidenceText((m) => ({ ...m, [row.id]: e.target.value }))} />
                      <button type="button" className="btn btn-ghost text-xs" onClick={() => void addEvidence(row)}>添加</button>
                    </div>
                  ) : null}
                </details>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

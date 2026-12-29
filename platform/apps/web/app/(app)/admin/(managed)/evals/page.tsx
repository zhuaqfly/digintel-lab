'use client';

// 评测回归（工具页，不占菜单）：从能力目录详情抽屉或发布管理进入；运行单个 Skill（SSE 逐例推送）、批量回归、用例结果表、均分趋势与历史；支持 ?skill= 预选
// 知识检索回归（卡片）：问题 → 期望命中的知识标题，不调用模型；纳入门禁（未通过时阻断全部项目类型启动与能力发布，阈值同 Skill 评测），由 /api/eval/retrieval 单独管理
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { RetrievalCase, RetrievalCaseResult } from '@digintel/eval';
import { api, streamEvalRun, type CaseRow, type RunRow } from '@/lib/eval-run-client';
import { PageHeader } from '@/components/shell/PageHeader';
import type { RetrievalRunRow } from '@/lib/kb/retrieval-eval';

interface SkillRow {
  id: string;
  name: string;
  description: string;
  cases: { name: string; rubric: { criterion: string; weight: number }[] }[];
}
interface Coverage {
  total: number;
  evaluable: number;
  missing: { id: string; name: string; domain: string | null }[];
}
interface BatchItem {
  skillId: string;
  run: RunRow | null;
  error: string;
}
/** 每个 Skill 的门禁状态（含无用例的 Skill）：最近评测 / 是否过发布门禁 / 因它被阻断的 active 项目类型 */
interface SkillStatus {
  id: string;
  name: string;
  latest: { passed: number; failed: number; avgScore: number; skillVersion: string | null; createdAt: string } | null;
  gate: { ok: boolean; reason?: string };
  blockedTypes: { id: string; name: string; reason: string }[];
}
/** 知识检索回归：用例 + 历史运行（最新在前） */
interface RetrievalState {
  cases: RetrievalCase[];
  runs: RetrievalRunRow[];
}
/** 知识检索回归门禁：最近运行 / 当前用例数 / 是否过门禁 / 被阻断的 active 项目类型（未通过时为全部） */
interface RetrievalGateStatus {
  latest: { passed: number; failed: number; avgScore: number; skillVersion: string | null } | null;
  caseCount: number;
  gate: { ok: boolean; reason?: string };
  blockedTypes: { id: string; name: string }[];
}
/** 检索回归表格行：有运行记录时取逐例结果，否则列用例（passed = null 表示尚未运行） */
interface RetrievalRow {
  name: string;
  query: string;
  passed: boolean | null;
  expect: { title: string; rank: number | null }[];
  unexpected: string[];
  hits: RetrievalCaseResult['hits'];
}

/** 均分趋势：时间正序的最近若干次评测，绿点通过 / 红点失败 */
function Trend({ runs }: { runs: RunRow[] }) {
  const w = 240;
  const h = 48;
  const pad = 6;
  const max = Math.max(5, ...runs.map((r) => r.avgScore));
  const x = (i: number) => pad + (runs.length > 1 ? (i * (w - pad * 2)) / (runs.length - 1) : (w - pad * 2) / 2);
  const y = (v: number) => h - pad - (v / max) * (h - pad * 2);
  const points = runs.map((r, i) => `${x(i)},${y(r.avgScore)}`).join(' ');
  return (
    <svg width={w} height={h} className="rounded border border-slate-200 bg-white" aria-label="均分趋势">
      <line x1={pad} x2={w - pad} y1={y(3)} y2={y(3)} stroke="#fcd34d" strokeDasharray="3 3" />
      {runs.length > 1 ? <polyline points={points} fill="none" stroke="#94a3b8" strokeWidth={1.5} /> : null}
      {runs.map((r, i) => (
        <circle key={r.id} cx={x(i)} cy={y(r.avgScore)} r={3} fill={r.failed ? '#dc2626' : '#059669'} />
      ))}
    </svg>
  );
}
export default function EvalsPage() {
  const [skills, setSkills] = useState<SkillRow[]>([]);
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [skillId, setSkillId] = useState('');
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [results, setResults] = useState<CaseRow[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<RunRow | null>(null);
  /** 批量回归结果（null = 未在批量模式） */
  const [batch, setBatch] = useState<BatchItem[] | null>(null);
  const [progress, setProgress] = useState('');
  const [status, setStatus] = useState<SkillStatus[]>([]);
  const [retrieval, setRetrieval] = useState<RetrievalState | null>(null);
  const [retrievalGate, setRetrievalGate] = useState<RetrievalGateStatus | null>(null);
  const [retrievalError, setRetrievalError] = useState('');
  const [retrievalRunning, setRetrievalRunning] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, r] = await Promise.all([api<{ skills: SkillRow[]; coverage: Coverage; status: SkillStatus[]; retrievalGate: RetrievalGateStatus }>('/api/eval/skills'), api<{ runs: RunRow[] }>('/api/eval/runs')]);
      setSkills(s.skills);
      setCoverage(s.coverage);
      setStatus(s.status);
      setRetrievalGate(s.retrievalGate);
      // ?skill= 预选（仅当该 Skill 有用例）；否则保持当前选择或取第一个
      const wanted = new URLSearchParams(window.location.search).get('skill');
      setSkillId((k) => k || (wanted && s.skills.some((x) => x.id === wanted) ? wanted : '') || s.skills[0]?.id || '');
      setRuns(r.runs);
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** 检索回归独立加载：用例文件不合法时只影响该卡片，不阻断 Skill 评测 */
  const loadRetrieval = useCallback(async () => {
    try {
      setRetrieval(await api<RetrievalState>('/api/eval/retrieval'));
    } catch (e) {
      setRetrievalError(e instanceof Error ? e.message : '加载失败');
    }
  }, []);

  useEffect(() => {
    void loadRetrieval();
  }, [loadRetrieval]);

  /** 评测或检索回归完成后刷新门禁状态（Skill 门禁列 + 检索门禁徽标）；失败不影响已完成的评测结果 */
  const refreshGate = useCallback(
    () =>
      api<{ status: SkillStatus[]; retrievalGate: RetrievalGateStatus }>('/api/eval/skills')
        .then((s) => {
          setStatus(s.status);
          setRetrievalGate(s.retrievalGate);
        })
        .catch(() => undefined),
    [],
  );

  /** 运行知识检索回归（不调用模型，一次返回全部用例结果） */
  async function runRetrieval() {
    if (retrievalRunning) return;
    setRetrievalRunning(true);
    setRetrievalError('');
    try {
      const { run } = await api<{ run: RetrievalRunRow }>('/api/eval/retrieval', { method: 'POST' });
      setRetrieval((r) => ({ cases: r?.cases ?? [], runs: [run, ...(r?.runs ?? []).filter((x) => x.id !== run.id)] }));
      void refreshGate();
    } catch (e) {
      setRetrievalError(e instanceof Error ? e.message : '运行失败');
    } finally {
      setRetrievalRunning(false);
    }
  }

  /** 运行单个 Skill 的评测（SSE 逐例推送），返回本次 RunRow 并刷新历史与门禁状态 */
  async function runOne(id: string, onCase?: (c: CaseRow) => void): Promise<RunRow> {
    const run = await streamEvalRun(id, onCase);
    setRuns((r) => [run, ...r.filter((x) => x.id !== run.id)]);
    void refreshGate();
    return run;
  }

  async function run() {
    if (!skillId || running) return;
    setRunning(true);
    setError('');
    setResults([]);
    setDone(null);
    setBatch(null);
    setProgress('');
    try {
      setDone(await runOne(skillId, (c) => setResults((r) => [...r, c])));
    } catch (e) {
      setError(e instanceof Error ? e.message : '运行失败');
    } finally {
      setRunning(false);
    }
  }

  /** 批量回归：对所有有用例的 Skill 顺序运行，汇总通过情况与均分；单个失败不中断 */
  async function runAll() {
    if (running || skills.length === 0) return;
    setRunning(true);
    setError('');
    setResults([]);
    setDone(null);
    setBatch([]);
    const summary: BatchItem[] = [];
    try {
      for (let i = 0; i < skills.length; i++) {
        const s = skills[i];
        setProgress(`正在评测 ${s.name}（${i + 1}/${skills.length}）`);
        try {
          summary.push({ skillId: s.id, run: await runOne(s.id), error: '' });
        } catch (e) {
          summary.push({ skillId: s.id, run: null, error: e instanceof Error ? e.message : '运行失败' });
        }
        setBatch([...summary]);
      }
    } finally {
      setRunning(false);
      setProgress('');
    }
  }

  const skillName = (id: string) => skills.find((s) => s.id === id)?.name ?? id;
  /** 当前 Skill 的历史均分（时间正序，最近 30 次），用于趋势图 */
  const trend = runs.filter((r) => r.skillId === skillId).slice(0, 30).reverse();
  /** 门禁状态表排序：阻断项目类型的在前，其次未过门禁的，其余按名称（服务端已排好） */
  const statusRows = [...status].sort((a, b) => Number(b.blockedTypes.length > 0) - Number(a.blockedTypes.length > 0) || Number(a.gate.ok) - Number(b.gate.ok));
  const latestRetrieval = retrieval?.runs[0] ?? null;
  const retrievalRows: RetrievalRow[] = latestRetrieval
    ? latestRetrieval.results
    : (retrieval?.cases ?? []).map((c) => ({ name: c.name, query: c.query, passed: null, expect: c.expectTitles.map((title) => ({ title, rank: null })), unexpected: [], hits: [] }));

  return (
    <div>
      <Link href="/admin/capabilities" className="text-xs text-indigo-600 hover:text-indigo-800">
        ← 返回能力目录
      </Link>
      <PageHeader
        title="评测回归"
        subtitle="按用例运行 Skill：确定性断言全过且 rubric 加权均分 ≥ 3 为通过；发布管理（能力发布）发版时自动评测并以最近一次结果作为门禁，项目类型模板也以同一判定阻断新项目（见下表「阻断的项目类型」）；本页用于不发布也回归、批量跑全部 Skill 与排查用例。知识检索回归在下方卡片单独运行，与 Skill 评测共用门禁阈值：未通过时阻断全部项目类型启动与能力发布。"
      />
      {coverage ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-slate-600">
          <span>
            评测覆盖：<span className="font-medium text-slate-900">可评测 {coverage.evaluable} / {coverage.total} Skill</span>
          </span>
          {coverage.missing.length ? (
            <details className="text-amber-700">
              <summary className="cursor-pointer">{coverage.missing.length} 个 Skill 尚无用例（无法通过发布门禁）</summary>
              <div className="mt-1 flex max-w-3xl flex-wrap gap-1">
                {coverage.missing.map((s) => (
                  <span key={s.id} className="badge bg-amber-50 text-amber-700" title={s.domain ?? '跨域通用'}>{s.name}</span>
                ))}
              </div>
            </details>
          ) : null}
        </p>
      ) : null}
      {status.length ? (
        <div className="card mt-3 p-2">
          <div className="mb-1 flex items-center justify-between px-2 text-xs">
            <span className="font-medium text-slate-700">Skill 评测与项目类型门禁</span>
            <span className="text-slate-500">
              {status.filter((s) => s.gate.ok).length} / {status.length} 个 Skill 过门禁 · {status.filter((s) => s.blockedTypes.length).length} 个 Skill 阻断了项目类型（修复并通过评测后自动解除）
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Skill</th>
                  <th>用例</th>
                  <th>最近评测</th>
                  <th>发布 / 模板门禁</th>
                  <th>阻断的项目类型</th>
                </tr>
              </thead>
              <tbody>
                {statusRows.map((s) => {
                  const evaluable = skills.find((x) => x.id === s.id);
                  return (
                    <tr key={s.id} className={s.gate.ok ? '' : 'bg-red-50/40'}>
                      <td>
                        <button type="button" className={'text-left ' + (evaluable ? 'text-blue-700 hover:underline' : 'text-slate-700 cursor-default')} disabled={!evaluable} onClick={() => setSkillId(s.id)} title={evaluable ? '选择此 Skill 后点「运行评测」' : '尚无评测用例，请先补充 capabilities/evals'}>
                          {s.name}
                        </button>
                      </td>
                      <td className="whitespace-nowrap">{evaluable ? <>{evaluable.cases.length} 条</> : <span className="text-amber-700">无用例</span>}</td>
                      <td className="whitespace-nowrap">
                        {s.latest ? (
                          <>
                            {s.latest.passed}/{s.latest.passed + s.latest.failed} 通过 · 均分 {s.latest.avgScore.toFixed(2)} · v{s.latest.skillVersion ?? '—'}
                            <div className="text-slate-400">{new Date(s.latest.createdAt).toLocaleString('zh-CN')}</div>
                          </>
                        ) : (
                          <span className="text-slate-400">尚无评测</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap">
                        {s.gate.ok ? <span className="badge bg-emerald-50 text-emerald-700">通过</span> : <span className="badge bg-red-50 text-red-700" title={s.gate.reason}>{s.gate.reason}</span>}
                      </td>
                      <td>
                        {s.blockedTypes.length ? (
                          s.blockedTypes.map((t) => (
                            <span key={t.id} className="badge mr-1 bg-amber-50 text-amber-700" title={t.reason}>
                              {t.name}
                            </span>
                          ))
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      <div className="card mt-3 p-2">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2 px-2 text-xs">
          <span className="font-medium text-slate-700">
            知识检索回归
            {retrieval ? <span className="ml-2 font-normal text-slate-500">{retrieval.cases.length} 条用例</span> : null}
          </span>
          <span className="flex flex-wrap items-center gap-2 text-slate-500">
            {retrievalGate ? (
              retrievalGate.gate.ok ? (
                <span className="badge bg-emerald-50 text-emerald-700" title={retrievalGate.caseCount ? '最近一次检索回归满足门禁阈值' : '尚无检索回归用例，不设门禁'}>{retrievalGate.caseCount ? '门禁通过' : '无用例 · 不设门禁'}</span>
              ) : (
                <span className="badge bg-red-50 text-red-700" title={retrievalGate.gate.reason}>门禁未通过</span>
              )
            ) : null}
            {latestRetrieval ? (
              <span className={latestRetrieval.failed ? 'text-red-700' : 'text-emerald-700'}>
                最近 {latestRetrieval.passed}/{latestRetrieval.passed + latestRetrieval.failed} 通过 · {new Date(latestRetrieval.createdAt).toLocaleString('zh-CN')}
              </span>
            ) : retrieval ? (
              <span>尚无记录</span>
            ) : null}
            {retrieval && retrieval.runs.length > 1 ? (
              <span className="flex items-center gap-1">
                历史
                {retrieval.runs.slice(1, 11).map((r) => (
                  <span key={r.id} className={'badge ' + (r.failed ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700')} title={new Date(r.createdAt).toLocaleString('zh-CN')}>
                    {r.passed}/{r.passed + r.failed}
                  </span>
                ))}
              </span>
            ) : null}
            <button type="button" className="btn btn-primary" disabled={retrievalRunning || !retrieval?.cases.length} onClick={() => void runRetrieval()}>
              {retrievalRunning ? '运行中…' : '运行检索回归'}
            </button>
          </span>
        </div>
        <p className="px-2 text-xs text-slate-500">问题 → 期望在检索结果（topK 内）中命中的知识标题（capabilities/evals/retrieval/*.yaml）；按已保存的检索配置在全局范围检索，调整同义词 / 条目类型权重 / 检索条数 / 向量权重 / Embedding 模型后在此回归。不调用对话模型（已配置 Embedding 时仅向量化查询）。纳入门禁：与 Skill 评测共用阈值，且用例增删后须重新运行；服务启动时若全局知识 / 用例 / 检索配置有变化会自动重跑（无变化时跳过），清理失效条目、重建条目后也会自动重跑，失败时门禁保持阻断。</p>
        {retrievalGate && !retrievalGate.gate.ok ? (
          <p className="mt-1 px-2 text-xs text-red-700">
            {retrievalGate.gate.reason}。能力发布已被阻断{retrievalGate.blockedTypes.length ? `，${retrievalGate.blockedTypes.map((t) => t.name).join('、')}（${retrievalGate.blockedTypes.length} 个项目类型）暂不能启动项目` : ''}，请点击「运行检索回归」重新运行；知识 / 用例 / 检索配置变更导致的阻断，服务下次启动时也会自动重跑。
          </p>
        ) : null}
        {retrievalError ? <p className="mt-1 px-2 text-xs text-red-700">{retrievalError}</p> : null}
        {retrievalRows.length ? (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>用例</th>
                  <th>问题</th>
                  <th>结果</th>
                  <th>期望命中（名次）</th>
                  <th>命中前 3 条</th>
                </tr>
              </thead>
              <tbody>
                {retrievalRows.map((r) => (
                  <tr key={r.name} className={r.passed === false ? 'bg-red-50/40' : ''}>
                    <td className="whitespace-nowrap text-slate-800">{r.name}</td>
                    <td className="text-slate-600">{r.query}</td>
                    <td className="whitespace-nowrap">
                      {r.passed === null ? <span className="text-slate-400">未运行</span> : r.passed ? <span className="badge bg-emerald-50 text-emerald-700">通过</span> : <span className="badge bg-red-50 text-red-700">未通过</span>}
                    </td>
                    <td>
                      {r.expect.map((e) => (
                        <span key={e.title} className={'badge mr-1 ' + (r.passed === null ? 'bg-slate-50 text-slate-600' : e.rank ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700')}>
                          {e.title}
                          {r.passed !== null ? (e.rank ? ' #' + e.rank : ' 未命中') : ''}
                        </span>
                      ))}
                      {r.unexpected.map((t) => (
                        <span key={t} className="badge mr-1 bg-red-50 text-red-700">不应出现：{t}</span>
                      ))}
                    </td>
                    <td className="text-slate-600">
                      {r.hits.length ? (
                        r.hits.slice(0, 3).map((h) => (
                          <Link key={h.id} href={'/admin/knowledge?q=' + encodeURIComponent(h.title)} className="mr-1 text-blue-700 hover:underline" title={h.source + ' · ' + h.kind + ' · ' + h.score + (h.parts ? `（关键词 ${h.parts.keyword ?? '—'} · 向量 ${h.parts.vector ?? '—'}）` : '')}>
                            {h.title}
                          </Link>
                        ))
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
      {error ? <p className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      {skills.length === 0 ? <p className="mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">目录中尚无评测用例（capabilities/evals/*.yaml），请先补充用例。</p> : null}
      <div className="toolbar mt-4">
        <select className="select w-auto max-w-sm" value={skillId} onChange={(e) => setSkillId(e.target.value)} disabled={running}>
          {skills.map((s) => (
            <option key={s.id} value={s.id}>{s.name}（{s.cases.length} 条用例）</option>
          ))}
        </select>
        <button type="button" className="btn btn-primary" disabled={!skillId || running} onClick={() => void run()}>{running && batch === null ? '运行中…' : '运行评测'}</button>
        <button type="button" className="btn btn-ghost" disabled={running || skills.length === 0} onClick={() => void runAll()} title="顺序运行全部有用例的 Skill">{running && batch !== null ? progress || '运行中…' : `全部评测（${skills.length}）`}</button>
        {done ? (
          <span className="text-xs text-slate-600">
            本次 {done.passed}/{done.passed + done.failed} 通过 · 均分 {done.avgScore.toFixed(2)} · {done.model}
          </span>
        ) : null}
        {trend.length ? (
          <span className="ml-auto text-xs text-slate-500">
            <div>最近 {trend.length} 次均分：{trend[0].avgScore.toFixed(2)} → {trend[trend.length - 1].avgScore.toFixed(2)}（虚线 = 门禁 3 分）</div>
            <Trend runs={trend} />
          </span>
        ) : null}
      </div>

      {batch ? (
        <div className="mt-3 rounded border border-slate-200 bg-white p-3 text-xs">
          <div className="mb-1 font-semibold text-slate-700">
            批量回归：{batch.filter((b) => b.run && b.run.failed === 0).length} / {skills.length} 个 Skill 全部用例通过
            {progress ? <span className="ml-2 font-normal text-slate-500">{progress}</span> : null}
          </div>
          <table className="w-full border-collapse">
            <thead>
              <tr className="text-left text-slate-500"><th className="py-1">Skill</th><th className="py-1">结果</th><th className="py-1">均分</th><th className="py-1">评测版本</th><th className="py-1">错误</th></tr>
            </thead>
            <tbody>
              {batch.map((b) => (
                <tr key={b.skillId} className="border-t border-slate-100">
                  <td className="py-1 text-slate-800">{skillName(b.skillId)}</td>
                  <td className={`whitespace-nowrap py-1 ${b.run ? (b.run.failed ? 'text-red-700' : 'text-emerald-700') : 'text-slate-400'}`}>{b.run ? `${b.run.passed}/${b.run.passed + b.run.failed} 通过` : '—'}</td>
                  <td className="whitespace-nowrap py-1">{b.run ? b.run.avgScore.toFixed(2) : '—'}</td>
                  <td className="whitespace-nowrap py-1 text-slate-500">{b.run?.skillVersion ?? '—'}</td>
                  <td className="py-1 text-red-700">{b.error}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-slate-500">批量结果按 Skill 取最近一次评测；发布门禁仍以各 Skill 最近一次评测为准。</p>
        </div>
      ) : null}

      {results.length ? (
        <table className="mt-4 w-full border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 text-left text-slate-500">
              <th className="border border-slate-200 px-2 py-1">用例</th>
              <th className="border border-slate-200 px-2 py-1">结果</th>
              <th className="border border-slate-200 px-2 py-1">断言</th>
              <th className="border border-slate-200 px-2 py-1">rubric 得分</th>
              <th className="border border-slate-200 px-2 py-1">评审理由</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => {
              const failedTerms = r.assertions.filter((a) => !a.ok).map((a) => a.detail ?? (a.type === 'include' ? `缺少「${a.term}」` : `出现「${a.term}」`));
              return (
                <tr key={`${r.index}-${r.name}`} className="align-top">
                  <td className="border border-slate-200 px-2 py-1 text-slate-800">{r.name}</td>
                  <td className="whitespace-nowrap border border-slate-200 px-2 py-1">{r.passed ? <span className="badge bg-emerald-50 text-emerald-700">通过</span> : <span className="badge bg-red-50 text-red-700">未通过</span>}</td>
                  <td className="border border-slate-200 px-2 py-1 text-slate-600">
                    {r.assertions.filter((a) => a.ok).length}/{r.assertions.length}
                    {failedTerms.length ? <div className="text-red-700">{failedTerms.join('；')}</div> : null}
                  </td>
                  <td className="border border-slate-200 px-2 py-1 text-slate-600">
                    {r.rubricScore.toFixed(1)}
                    {r.reviewError ? <div className="text-red-700">{r.reviewError}</div> : null}
                  </td>
                  <td className="border border-slate-200 px-2 py-1 text-slate-600">
                    {r.reason || '—'}
                    {r.output ? (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-slate-500">查看输出</summary>
                        <pre className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-xs">{r.output}</pre>
                      </details>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}

      <h2 className="mt-6 text-sm font-semibold text-slate-700">历史记录</h2>
      {runs.length === 0 ? <p className="mt-1 text-xs text-slate-400">尚无评测记录</p> : null}
      <ul className="mt-1 space-y-2">
        {runs.map((r) => (
          <li key={r.id} className="rounded border border-slate-200 bg-white p-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-slate-600">
              <span className="font-medium text-slate-800">{skillName(r.skillId)}</span>
              <span>{r.passed}/{r.passed + r.failed} 通过</span>
              <span>均分 {r.avgScore.toFixed(2)}</span>
              <span className="text-slate-400">{r.model}</span>
              <span className="text-slate-400">{new Date(r.createdAt).toLocaleString('zh-CN')}</span>
            </div>
            <ul className="mt-1 space-y-0.5">
              {r.results.map((c) => (
                <li key={c.name} className={c.passed ? 'text-slate-600' : 'text-red-700'}>
                  {c.passed ? '✓' : '✗'} {c.name}（{c.rubricScore.toFixed(1)} 分）{c.reviewError ? ` · ${c.reviewError}` : ''}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

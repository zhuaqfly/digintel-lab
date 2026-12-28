'use client';

// 发布管理：目录 Skill / Agent 的发布动作（目录版本 → 灰度 → 全量；回滚 / 停用）与发布历史，按在用状态分组。
// Skill 发布为服务端异步任务（评测 → 门禁 → 发布）：提交后即可离开本页，「发布任务」按轮询显示进度与结果，完成后自动刷新列表；阶段 / 专业域归属与详情见「能力目录」
import Link from 'next/link';
import { PageHeader } from '@/components/shell/PageHeader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type Kind = 'skill' | 'agent';
type Status = 'draft' | 'gray' | 'active' | 'rolled_back' | 'retired';
interface CapabilityRow {
  kind: Kind;
  capabilityId: string;
  name: string;
  description: string;
  catalogVersion: string;
  stages: string[];
  domain: string | null;
  evalCases: number;
  active: { id: string; version: string; activatedAt: string | null } | null;
  gray: { id: string; version: string; grayPercent: number } | null;
  draft: { id: string; version: string } | null;
  latestEval: { id: string; passed: number; failed: number; avgScore: number; skillVersion: string | null; createdAt: string } | null;
  releaseCount: number;
}
interface ReleaseRow {
  id: string;
  kind: Kind;
  capabilityId: string;
  version: string;
  status: Status;
  grayPercent: number;
  evalRunId: string | null;
  releasedByName: string | null;
  createdAt: string;
  activatedAt: string | null;
}
/** 服务端异步发布任务（lib/marketplace-jobs） */
interface JobRow {
  id: string;
  kind: Kind;
  capabilityId: string;
  capabilityName: string;
  version: string;
  action: 'publish' | 'gray';
  grayPercent: number;
  status: 'running' | 'done' | 'failed';
  phase: 'eval' | 'gate' | 'release';
  casesDone: number;
  casesTotal: number;
  passed: number;
  failed: number;
  avgScore: number | null;
  evalRunId: string | null;
  releaseId: string | null;
  error: string | null;
  errorCode: string | null;
  startedAt: string;
  finishedAt: string | null;
  startedByName: string;
}

const STATUS_LABEL: Record<Status, string> = { draft: '草稿', gray: '灰度中', active: '已全量', rolled_back: '已回滚', retired: '已停用' };
const STATUS_CLASS: Record<Status, string> = {
  draft: 'bg-slate-100 text-slate-600',
  gray: 'bg-amber-50 text-amber-700',
  active: 'bg-emerald-50 text-emerald-700',
  rolled_back: 'bg-slate-100 text-slate-500',
  retired: 'bg-red-50 text-red-700',
};
const GRAY_PERCENT = 10;
const POLL_MS = 2000;

/** 能力的在用状态（分组顺序）：未发布（含草稿 / 无记录，线上直接使用目录内容）→ 灰度中 → 已全量 */
type LiveStatus = 'unreleased' | 'gray' | 'active';
const LIVE_ORDER: LiveStatus[] = ['unreleased', 'gray', 'active'];
const LIVE_LABEL: Record<LiveStatus, string> = { unreleased: '未发布', gray: '灰度中', active: '已全量' };
const LIVE_HINT: Record<LiveStatus, string> = { unreleased: '线上直接使用目录内容', gray: '仅灰度桶内的项目使用灰度版本', active: '全量版本对所有项目生效' };
const liveStatus = (c: CapabilityRow): LiveStatus => (c.gray ? 'gray' : c.active ? 'active' : 'unreleased');

const PHASES: { key: JobRow['phase']; label: string }[] = [{ key: 'eval', label: '评测' }, { key: 'gate', label: '门禁' }, { key: 'release', label: '发布' }];
const JOB_CLASS: Record<JobRow['status'], string> = { running: 'bg-indigo-50 text-indigo-700', done: 'bg-emerald-50 text-emerald-700', failed: 'bg-red-50 text-red-700' };
const JOB_LABEL: Record<JobRow['status'], string> = { running: '进行中', done: '已完成', failed: '失败' };
const jobTitle = (j: JobRow) => `${j.kind === 'skill' ? '评测并' : ''}${j.action === 'gray' ? '灰度' : '全量'}发布`;
const jobResult = (j: JobRow) =>
  `已${j.action === 'gray' ? `进入灰度（${j.grayPercent}%）` : '全量发布'} v${j.version}` +
  (j.kind === 'skill' && j.avgScore !== null ? `，评测通过 ${j.passed}/${j.passed + j.failed}，均分 ${j.avgScore.toFixed(2)}` : '');
const secondsBetween = (from: string, to: string | null) => Math.max(0, Math.round(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 1000));

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? `请求失败 ${res.status}`);
  return data as T;
}
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export default function MarketplacePage() {
  const [capabilities, setCapabilities] = useState<CapabilityRow[]>([]);
  const [releases, setReleases] = useState<ReleaseRow[]>([]);
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [kind, setKind] = useState<'all' | Kind>('all');
  const [filter, setFilter] = useState<'all' | 'released'>('all');
  const [query, setQuery] = useState('');
  const [historyFilter, setHistoryFilter] = useState('');
  /** 同步操作（Agent 发布 / 灰度转全量 / 回滚 / 停用）进行中的 key */
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [errorSkill, setErrorSkill] = useState('');
  const [notice, setNotice] = useState('');
  /** 上次轮询时仍在运行的任务 id：用于发现「刚结束」的任务，刷新列表并提示结果 */
  const runningIds = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const [c, r] = await Promise.all([api<{ capabilities: CapabilityRow[] }>('/api/admin/marketplace/capabilities'), api<{ releases: ReleaseRow[] }>('/api/admin/marketplace/releases')]);
      setCapabilities(c.capabilities);
      setReleases(r.releases);
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    }
  }, []);

  const refreshJobs = useCallback(async () => {
    let next: JobRow[];
    try {
      next = (await api<{ jobs: JobRow[] }>('/api/admin/marketplace/jobs')).jobs;
    } catch {
      return; // 轮询失败不打扰，下一轮重试
    }
    setJobs(next);
    const justFinished = next.filter((j) => j.status !== 'running' && runningIds.current.has(j.id));
    runningIds.current = new Set(next.filter((j) => j.status === 'running').map((j) => j.id));
    if (!justFinished.length) return;
    await load();
    const latest = justFinished[0];
    setNotice(latest.status === 'done' ? `「${latest.capabilityName}」${jobResult(latest)}` : '');
    setError(latest.status === 'failed' ? `「${latest.capabilityName}」发布失败：${latest.error ?? '未知错误'}` : '');
    setErrorSkill(latest.status === 'failed' && latest.kind === 'skill' ? latest.capabilityId : '');
  }, [load]);

  useEffect(() => {
    void load();
    void refreshJobs();
  }, [load, refreshJobs]);

  const hasRunning = jobs.some((j) => j.status === 'running');
  useEffect(() => {
    if (!hasRunning) return;
    const timer = setInterval(() => void refreshJobs(), POLL_MS);
    return () => clearInterval(timer);
  }, [hasRunning, refreshJobs]);

  // 切回本页标签时立即刷新任务（离开期间完成的任务在此提示）
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshJobs();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshJobs]);

  async function act(key: string, url: string, init: RequestInit, done: string, evalSkillId = '') {
    if (busy) return;
    setBusy(key);
    setError('');
    setErrorSkill('');
    setNotice('');
    try {
      await api(url, init);
      setNotice(done);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
      setErrorSkill(evalSkillId);
    } finally {
      setBusy('');
    }
  }

  /** Skill：提交服务端异步任务（评测 → 门禁 → 发布）后立即返回，进度见「发布任务」，可离开本页；Agent 无评测，同步发布 */
  function publish(c: CapabilityRow, action: 'publish' | 'gray') {
    const grayPercent = action === 'gray' ? GRAY_PERCENT : undefined;
    const key = `${c.kind}:${c.capabilityId}`;
    if (c.kind === 'agent') {
      void act(key, '/api/admin/marketplace/releases', post({ kind: c.kind, capabilityId: c.capabilityId, action, grayPercent }), action === 'gray' ? `「${c.name}」已进入灰度（${GRAY_PERCENT}%）` : `「${c.name}」已全量发布`);
      return;
    }
    void (async () => {
      if (busy) return;
      setBusy(key);
      setError('');
      setErrorSkill('');
      setNotice('');
      try {
        const r = await api<{ job: JobRow }>('/api/admin/marketplace/releases', post({ kind: c.kind, capabilityId: c.capabilityId, action, grayPercent, runEval: true }));
        runningIds.current.add(r.job.id);
        setJobs((prev) => (prev.some((j) => j.id === r.job.id) ? prev : [r.job, ...prev]));
        setNotice(`已提交「${c.name}」：后台评测并${action === 'gray' ? '进入灰度' : '全量发布'}，可离开本页，稍后在「发布任务」查看结果`);
      } catch (e) {
        setError(e instanceof Error ? e.message : '提交失败');
        setErrorSkill(c.capabilityId);
      } finally {
        setBusy('');
      }
    })();
  }

  /** 对在用版本（active / gray）的流转：灰度转全量 / 回滚 / 停用（后两者需确认） */
  function transition(c: CapabilityRow, which: 'active' | 'gray', action: 'activate' | 'rollback' | 'retire') {
    const live = which === 'active' ? c.active : c.gray;
    if (!live) return;
    const what = `${which === 'active' ? '全量' : '灰度'}版本 v${live.version}`;
    const confirmText: Record<typeof action, string> = {
      activate: `将「${c.name}」的灰度版本 v${live.version} 转为全量？所有项目将使用该版本。`,
      rollback: `回滚「${c.name}」的${what}？将恢复上一全量版本；若没有则线上直接使用目录内容。`,
      retire: `停用「${c.name}」的${what}？停用后${which === 'active' ? '线上直接使用目录内容' : '其余项目继续使用全量版本或目录内容'}。`,
    };
    if (action !== 'activate' && !window.confirm(confirmText[action])) return;
    const done: Record<typeof action, string> = { activate: `「${c.name}」灰度版本已转为全量`, rollback: `「${c.name}」已回滚`, retire: `「${c.name}」已停用` };
    void act(`${live.id}:${action}`, `/api/admin/marketplace/releases/${live.id}`, post({ action }), done[action]);
  }

  async function clearFinished() {
    try {
      await api('/api/admin/marketplace/jobs', { method: 'DELETE' });
      await refreshJobs();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    }
  }

  const nameOf = (kind: Kind, capabilityId: string) => capabilities.find((c) => c.kind === kind && c.capabilityId === capabilityId)?.name ?? capabilityId;

  const skills = capabilities.filter((c) => c.kind === 'skill');
  const evaluable = skills.filter((s) => s.evalCases > 0).length;
  const runningJobs = useMemo(() => jobs.filter((j) => j.status === 'running'), [jobs]);
  const finishedCount = jobs.length - runningJobs.length;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return capabilities.filter((c) => (kind === 'all' || c.kind === kind) && (filter === 'all' || c.releaseCount > 0) && (!q || c.name.toLowerCase().includes(q) || c.capabilityId.toLowerCase().includes(q)));
  }, [capabilities, kind, filter, query]);
  /** 按在用状态分组：灰度优先于全量（同能力两者并存时归入灰度中，行内同时展示） */
  const groups = useMemo(() => LIVE_ORDER.map((status) => ({ status, rows: shown.filter((c) => liveStatus(c) === status) })).filter((g) => g.rows.length > 0), [shown]);
  const shownReleases = historyFilter ? releases.filter((r) => `${r.kind}:${r.capabilityId}` === historyFilter) : releases;

  return (
    <div>
      <PageHeader
        title="能力发布"
        subtitle="把目录中的 Skill / Agent 版本发布为灰度或全量，可回滚、停用；Skill 发布会在服务端后台先评测目录版本并通过门禁，提交后可离开本页。"
        actions={
          <Link href="/admin/capabilities" className="btn btn-ghost btn-sm">
            能力目录
          </Link>
        }
      />
      <p className="mt-3 text-xs text-slate-600">
        评测覆盖：<span className="font-medium text-slate-900">可评测 {evaluable} / {skills.length} Skill</span>
        {evaluable < skills.length ? <span className="text-amber-700">（{skills.length - evaluable} 个 Skill 尚无用例，无法通过发布门禁）</span> : null}
      </p>
      {error ? (
        <p className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
          {errorSkill ? (
            <>
              {' '}
              <Link href={`/admin/evals?skill=${errorSkill}`} className="underline">去评测「{nameOf('skill', errorSkill)}」</Link>
            </>
          ) : null}
        </p>
      ) : null}
      {notice ? <p className="mt-3 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{notice}</p> : null}

      {jobs.length > 0 ? (
        <section className="mt-4 rounded border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
            <h2 className="text-sm font-semibold text-slate-700">
              发布任务
              <span className="ml-2 font-normal text-slate-400">{runningJobs.length} 进行中 · {finishedCount} 已结束</span>
            </h2>
            {finishedCount > 0 ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void clearFinished()}>清空已结束</button>
            ) : null}
          </div>
          <p className="px-3 pt-2 text-xs text-slate-500">任务在服务端后台执行，无需停留本页；结束后自动刷新下方列表。</p>
          <ul className="divide-y divide-slate-100 px-3">
            {jobs.map((j) => {
              const steps = PHASES.filter((p) => j.kind === 'skill' || p.key !== 'eval');
              const current = steps.findIndex((p) => p.key === j.phase);
              return (
                <li key={j.id} className="py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`badge ${JOB_CLASS[j.status]}`}>{JOB_LABEL[j.status]}</span>
                    <span className="font-medium text-slate-800">{jobTitle(j)}「{j.capabilityName}」</span>
                    <span className="badge bg-slate-100 text-slate-600">v{j.version}</span>
                    <span className="text-slate-400">{j.startedByName}</span>
                    <span className="text-slate-400">{secondsBetween(j.startedAt, j.finishedAt)} 秒</span>
                  </div>
                  {j.status === 'running' ? (
                    <div className="mt-1 flex flex-wrap items-center gap-3">
                      <span className="text-slate-600">
                        {steps.map((p, i) => (
                          <span key={p.key} className={i < current ? 'text-slate-400' : i === current ? 'font-medium text-indigo-700' : 'text-slate-300'}>
                            {i > 0 ? <span className="mx-1 text-slate-300">›</span> : null}
                            {p.label}
                          </span>
                        ))}
                      </span>
                      {j.phase === 'eval' && j.casesTotal > 0 ? (
                        <>
                          <div className="h-1.5 w-40 overflow-hidden rounded bg-slate-100">
                            <div className="h-full rounded bg-indigo-500 transition-all" style={{ width: `${Math.round((j.casesDone / j.casesTotal) * 100)}%` }} />
                          </div>
                          <span className={j.failed ? 'text-amber-700' : 'text-slate-600'}>
                            评测 {j.casesDone}/{j.casesTotal} · 通过 {j.passed} · 失败 {j.failed}
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-500">{j.phase === 'gate' ? '正在检查发布门禁…' : '正在创建发布记录…'}</span>
                      )}
                    </div>
                  ) : j.status === 'done' ? (
                    <p className="mt-1 text-emerald-700">{jobResult(j)}</p>
                  ) : (
                    <p className="mt-1 text-red-700">
                      发布失败：{j.error}
                      {j.kind === 'skill' ? (
                        <>
                          {' '}
                          <Link href={`/admin/evals?skill=${j.capabilityId}`} className="underline">去评测「{j.capabilityName}」</Link>
                        </>
                      ) : null}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <div className="toolbar mt-4">
        <input className="search" placeholder="搜索能力名称 / id" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="text-xs text-slate-500">类型</span>
        <div className="segmented">
          {(['all', 'skill', 'agent'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{k === 'all' ? '全部' : k === 'skill' ? 'Skill' : 'Agent'}</button>
          ))}
        </div>
        <span className="text-xs text-slate-500">发布</span>
        <div className="segmented">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>全部 <span className="ml-1 text-slate-400">{capabilities.length}</span></button>
          <button type="button" aria-pressed={filter === 'released'} onClick={() => setFilter('released')}>有发布记录 <span className="ml-1 text-slate-400">{capabilities.filter((c) => c.releaseCount > 0).length}</span></button>
        </div>
      </div>

      {groups.map((g) => (
        <section key={g.status} className="mt-4">
          <h2 className="text-sm font-semibold text-slate-700">
            {LIVE_LABEL[g.status]}
            <span className="ml-1 font-normal text-slate-400">{g.rows.length}</span>
            <span className="ml-2 text-xs font-normal text-slate-400">{LIVE_HINT[g.status]}</span>
          </h2>
          <table className="mt-1 w-full border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-left text-slate-500">
                <th className="border border-slate-200 px-2 py-1">能力</th>
                <th className="border border-slate-200 px-2 py-1">在用版本</th>
                <th className="border border-slate-200 px-2 py-1">目录版本</th>
                <th className="border border-slate-200 px-2 py-1">最近评测</th>
                <th className="border border-slate-200 px-2 py-1">操作</th>
              </tr>
            </thead>
            <tbody>
              {g.rows.map((c) => {
                const canPublish = c.catalogVersion !== c.active?.version && c.catalogVersion !== c.gray?.version;
                const evalStale = !!c.latestEval && c.latestEval.skillVersion !== c.catalogVersion;
                const running = runningJobs.find((j) => j.kind === c.kind && j.capabilityId === c.capabilityId);
                /** 有同步操作或本行有发布任务在进行：只锁本行按钮，其他行仍可操作 */
                const rowBusy = !!busy || !!running;
                return (
                  <tr key={`${c.kind}:${c.capabilityId}`} className="align-top">
                    <td className="border border-slate-200 px-2 py-1">
                      <div className="font-medium text-slate-800">{c.name}</div>
                      <div className="text-slate-400">
                        <span className="badge mr-1 bg-slate-100 text-slate-600">{c.kind}</span>
                        {c.capabilityId}
                      </div>
                    </td>
                    <td className="whitespace-nowrap border border-slate-200 px-2 py-1 text-slate-600">
                      {c.active ? <div>全量 <span className="badge bg-emerald-50 text-emerald-700">v{c.active.version}</span></div> : null}
                      {c.gray ? <div>灰度 <span className="badge bg-amber-50 text-amber-700">v{c.gray.version} · {c.gray.grayPercent}%</span></div> : null}
                      {c.draft ? <div>草稿 <span className="badge bg-slate-100 text-slate-600">v{c.draft.version}</span></div> : null}
                      {!c.active && !c.gray && !c.draft ? <span className="text-slate-400">无发布记录</span> : null}
                    </td>
                    <td className="whitespace-nowrap border border-slate-200 px-2 py-1 text-slate-600">
                      {c.catalogVersion}
                      {canPublish && (c.active || c.gray) ? <span className="badge ml-1 bg-amber-50 text-amber-700">待发布</span> : null}
                    </td>
                    <td className="border border-slate-200 px-2 py-1">
                      {c.kind === 'agent' ? (
                        <span className="text-slate-400">无评测集 · 以目录检查为门禁</span>
                      ) : c.evalCases === 0 ? (
                        <span className="text-amber-700">无用例 · 无法通过门禁</span>
                      ) : (
                        <>
                          <div className="text-slate-600">
                            <Link href={`/admin/evals?skill=${c.capabilityId}`} className="text-blue-700 underline">用例 {c.evalCases} 条</Link>
                            {c.latestEval ? (
                              <span className={c.latestEval.failed ? 'ml-2 text-red-700' : 'ml-2'}>
                                通过 {c.latestEval.passed}/{c.latestEval.passed + c.latestEval.failed} · 均分 {c.latestEval.avgScore.toFixed(2)}
                              </span>
                            ) : (
                              <span className="ml-2 text-slate-400">尚无评测</span>
                            )}
                          </div>
                          {c.latestEval ? (
                            <div className={evalStale ? 'text-amber-700' : 'text-slate-500'} title={evalStale ? '与目录版本不一致；发布时会自动重新评测目录版本' : undefined}>
                              评测版本 {c.latestEval.skillVersion ?? '—'}{evalStale ? ' · 发布时自动重评' : ''}
                            </div>
                          ) : null}
                        </>
                      )}
                    </td>
                    <td className="border border-slate-200 px-2 py-1">
                      {running ? (
                        <div className="flex items-center gap-2 text-indigo-700">
                          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-indigo-500" />
                          发布中 · {PHASES.find((p) => p.key === running.phase)?.label}
                          {running.phase === 'eval' && running.casesTotal > 0 ? ` ${running.casesDone}/${running.casesTotal}` : ''}
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {canPublish ? (
                            <>
                              <button type="button" className="btn btn-primary" disabled={rowBusy} title="推荐：评测通过后先向 10% 的项目灰度发布，确认无误再点「灰度转全量」；可随时停用灰度，不影响其他项目" onClick={() => publish(c, 'gray')}>{c.kind === 'skill' ? '评测并灰度' : '灰度发布'}</button>
                              <button type="button" className="btn btn-success" disabled={rowBusy} title="跳过灰度：评测通过后立即对所有项目生效，出问题只能回滚" onClick={() => publish(c, 'publish')}>直接全量</button>
                            </>
                          ) : (
                            <span className="text-slate-400">{c.active ? '目录版本已全量' : '目录版本灰度中'}</span>
                          )}
                          {c.gray ? (
                            <>
                              <button type="button" className="btn btn-success" disabled={rowBusy} onClick={() => transition(c, 'gray', 'activate')}>灰度转全量</button>
                              <button type="button" className="btn btn-danger" disabled={rowBusy} onClick={() => transition(c, 'gray', 'retire')}>停用灰度</button>
                            </>
                          ) : null}
                          {c.active ? (
                            <>
                              <button type="button" className="btn btn-warning" disabled={rowBusy} onClick={() => transition(c, 'active', 'rollback')}>回滚</button>
                              <button type="button" className="btn btn-danger" disabled={rowBusy} onClick={() => transition(c, 'active', 'retire')}>停用</button>
                            </>
                          ) : null}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ))}
      {groups.length === 0 ? <p className="mt-4 text-xs text-slate-400">没有符合条件的能力</p> : null}

      <div className="toolbar mt-6">
        <h2 className="text-sm font-semibold text-slate-800">发布历史</h2>
        <select className="select w-auto" value={historyFilter} onChange={(e) => setHistoryFilter(e.target.value)}>
          <option value="">全部能力</option>
          {capabilities.map((c) => (
            <option key={`${c.kind}:${c.capabilityId}`} value={`${c.kind}:${c.capabilityId}`}>{c.kind === 'skill' ? 'Skill' : 'Agent'} · {c.name}</option>
          ))}
        </select>
      </div>
      {shownReleases.length === 0 ? <p className="mt-1 text-xs text-slate-400">尚无发布记录</p> : null}
      <ul className="mt-1 space-y-1">
        {shownReleases.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600">
            <span className="badge bg-slate-100 text-slate-600">{r.kind}</span>
            <span className="font-medium text-slate-800">{nameOf(r.kind, r.capabilityId)}</span>
            <span>v{r.version}</span>
            <span className={`badge ${STATUS_CLASS[r.status]}`}>{STATUS_LABEL[r.status]}</span>
            {r.status === 'gray' ? <span>{r.grayPercent}%</span> : null}
            {r.evalRunId ? <Link href={`/admin/evals?skill=${r.capabilityId}`} className="text-blue-700 underline">评测 {r.evalRunId.slice(0, 8)}</Link> : null}
            <span className="text-slate-400">{r.releasedByName ?? '—'}</span>
            <span className="text-slate-400">{new Date(r.createdAt).toLocaleString('zh-CN')}</span>
            {r.status === 'draft' ? (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={!!busy}
                onClick={() => {
                  if (window.confirm(`停用「${nameOf(r.kind, r.capabilityId)}」的草稿 v${r.version}？`)) void act(`${r.id}:retire`, `/api/admin/marketplace/releases/${r.id}`, post({ action: 'retire' }), '草稿已停用');
                }}
              >
                停用
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

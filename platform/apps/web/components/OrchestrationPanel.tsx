'use client';
// 编排页签：发起多 Agent 编排（Plan → Execute → Observe → Reflect），实时展示步骤进度，支持暂停 / 恢复 / 取消 / 人工接管 / 保存为交付物
import { useCallback, useEffect, useRef, useState } from 'react';
import { MarkdownView } from '@/components/MarkdownView';
import { DeliverableSelect, useDeliverables } from '@/components/DeliverableSelect';

export interface OrchestrationStepView {
  id: string;
  position: number;
  agentId: string;
  skillId: string | null;
  title: string;
  objective: string;
  dependsOn: number[];
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  output: string | null;
  reflection: { ok?: boolean; issues?: string[]; attempts?: number; takeover?: boolean } | null;
  attempts: number;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface OrchestrationRunView {
  id: string;
  stageKey: string | null;
  goal: string;
  status: string;
  currentStep: number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  steps: OrchestrationStepView[];
  summary: { total: number; done: number; failed: number };
}

const ACTIVE = new Set(['planning', 'running']);
const STATUS_LABEL: Record<string, string> = {
  planning: '规划中', running: '运行中', paused: '已暂停', completed: '已完成', failed: '失败', cancelled: '已取消', interrupted: '已中断',
};
const STEP_LABEL: Record<string, string> = { pending: '待执行', running: '执行中', done: '完成', failed: '待补充', skipped: '跳过' };

async function consumeSse(res: Response, onEvent: (event: string, data: unknown) => void) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trim());
      }
      if (data.length) {
        try {
          onEvent(event, JSON.parse(data.join('\n')));
        } catch {
          /* ignore partial frames */
        }
      }
    }
  }
}

export function OrchestrationPanel({ projectId, enterpriseId, canManage, stageKey, onError }: { projectId: string; enterpriseId: string | null; canManage: boolean; stageKey: string | null; onError: (message: string) => void }) {
  const [goal, setGoal] = useState('');
  const [runs, setRuns] = useState<OrchestrationRunView[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [tokens, setTokens] = useState<Record<number, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [notice, setNotice] = useState('');
  const [deliverableId, setDeliverableId] = useState<string | null>(null);
  const deliverables = useDeliverables(enterpriseId);
  const runningRef = useRef(false);

  const active = runs.find((r) => r.id === activeId) ?? null;

  const load = useCallback(async () => {
    const res = await fetch(`/api/projects/${projectId}/orchestration/runs`);
    if (!res.ok) return;
    const data = (await res.json()) as { runs: OrchestrationRunView[] };
    setRuns(data.runs);
    setActiveId((prev) => prev && data.runs.some((r) => r.id === prev) ? prev : (data.runs[0]?.id ?? null));
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  // 运行中且未建立实时流时轮询详情
  useEffect(() => {
    if (!active || streaming || !ACTIVE.has(active.status)) return;
    const timer = setInterval(async () => {
      const res = await fetch(`/api/orchestration/runs/${active.id}`);
      if (!res.ok) return;
      const data = (await res.json()) as { run: OrchestrationRunView };
      setRuns((prev) => prev.map((r) => (r.id === data.run.id ? data.run : r)));
    }, 2500);
    return () => clearInterval(timer);
  }, [active, streaming]);

  const patchRun = (id: string, fn: (r: OrchestrationRunView) => OrchestrationRunView) => setRuns((prev) => prev.map((r) => (r.id === id ? fn(r) : r)));

  const start = async () => {
    if (!goal.trim() || runningRef.current) return;
    runningRef.current = true;
    setStreaming(true);
    setTokens({});
    setNotice('');
    try {
      const res = await fetch(`/api/projects/${projectId}/orchestration/runs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ goal: goal.trim(), stageKey: stageKey ?? undefined }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(err.error?.message ?? `HTTP ${res.status}`);
      }
      await consumeSse(res, (event, data) => {
        const d = data as { runId?: string; status?: string; steps?: OrchestrationStepView[]; position?: number; text?: string; issues?: string[]; attempt?: number } & Partial<OrchestrationRunView>;
        if (event === 'plan') {
          const runId = d.runId ?? '';
          setActiveId(runId);
          const steps = d.steps ?? [];
          setRuns((prev) => [
            { id: runId, stageKey, goal, status: 'running', currentStep: 0, error: null, createdAt: new Date().toISOString(), finishedAt: null, steps, summary: { total: steps.length, done: 0, failed: 0 } },
            ...prev.filter((r) => r.id !== runId),
          ]);
        } else if (event === 'step_start') {
          setTokens((t) => ({ ...t, [d.position!]: '' }));
          patchRun(d.runId ?? activeId ?? '', (r) => ({ ...r, steps: r.steps.map((s) => (s.position === d.position ? { ...s, status: 'running' } : s)) }));
        } else if (event === 'step_token') {
          setTokens((t) => ({ ...t, [d.position!]: (t[d.position!] ?? '') + (d.text ?? '') }));
        } else if (event === 'step_observe' || event === 'step_retry') {
          patchRun(d.runId ?? activeId ?? '', (r) => ({ ...r, steps: r.steps.map((s) => (s.position === d.position ? { ...s, reflection: { ...s.reflection, issues: d.issues, attempts: d.attempt } } : s)) }));
        } else if (event === 'step_done' || event === 'step_failed') {
          setTokens((t) => ({ ...t, [d.position!]: '' }));
        } else if (event === 'done') {
          if (d.steps) {
            const full = d as unknown as OrchestrationRunView;
            setActiveId(full.id);
            setRuns((prev) => (prev.some((r) => r.id === full.id) ? prev.map((r) => (r.id === full.id ? full : r)) : [full, ...prev]));
          } else if (d.status) {
            patchRun(d.runId ?? activeId ?? '', (r) => ({ ...r, status: d.status! }));
          }
        } else if (event === 'error') {
          onError((d as { message?: string }).message ?? '编排失败');
        }
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : '发起编排失败');
    } finally {
      runningRef.current = false;
      setStreaming(false);
      void load();
    }
  };

  const act = async (action: 'pause' | 'resume' | 'cancel') => {
    if (!active) return;
    const res = await fetch(`/api/orchestration/runs/${active.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      onError(err.error?.message ?? `操作失败（${res.status}）`);
      return;
    }
    const data = (await res.json()) as { run: OrchestrationRunView };
    patchRun(active.id, (r) => ({ ...r, status: data.run.status }));
  };

  const takeover = async () => {
    if (!active || !editing) return;
    const res = await fetch(`/api/orchestration/steps/${editing}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ output: editText }) });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      onError(err.error?.message ?? '保存失败');
      return;
    }
    setEditing(null);
    await load();
  };

  const saveArtifact = async () => {
    if (!active) return;
    const res = await fetch(`/api/orchestration/runs/${active.id}/artifact`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deliverableId: deliverableId ?? undefined }) });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      onError(err.error?.message ?? '生成交付物失败');
      return;
    }
    setNotice(`已生成交付物（草稿）${deliverableId ? `，已绑定「${deliverables.find((d) => d.id === deliverableId)?.name ?? ''}」` : ''}，请在「交付物」页签查看并提交评审`);
  };

  const live = (s: OrchestrationStepView) => (s.status === 'running' ? tokens[s.position] : undefined);

  return (
    <div className="flex h-full flex-col gap-3 p-3 text-xs text-slate-700">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">多 Agent 编排</span>
          <span className="text-[10px] text-slate-400">Plan → Execute → Observe → Reflect；步骤失败自动降级为「待补充」</span>
        </div>
        <textarea
          className="input min-h-[56px] w-full resize-y text-xs"
          placeholder="描述本阶段的编排目标，例如：基于调研资料完成数据治理现状评估并给出改进建议"
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          disabled={!canManage}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-primary" onClick={() => void start()} disabled={!canManage || goal.trim().length < 5 || streaming}>
            {streaming ? '编排中…' : '开始编排'}
          </button>
          <span className="text-[10px] text-slate-400">阶段：{active?.stageKey ?? stageKey ?? '当前阶段'}</span>
          {notice ? <span className="text-[10px] text-emerald-700">{notice}</span> : null}
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-2 overflow-hidden">
        <div className="flex flex-wrap gap-1">
          {runs.map((r) => (
            <button key={r.id} type="button" onClick={() => setActiveId(r.id)} className={`rounded border px-2 py-0.5 text-[10px] ${r.id === activeId ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 text-slate-600 hover:bg-slate-100'}`}>
              {r.goal.slice(0, 16)} · {STATUS_LABEL[r.status] ?? r.status} · {r.summary.done}/{r.summary.total}
            </button>
          ))}
        </div>

        {active ? (
          <div className="card flex flex-1 flex-col overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-2">
              <div className="min-w-0">
                <div className="truncate text-xs font-medium">{active.goal}</div>
                <div className="mt-0.5 text-[10px] text-slate-500">
                  状态：{STATUS_LABEL[active.status] ?? active.status}；完成 {active.summary.done} / {active.summary.total}；待补充 {active.summary.failed}
                  {active.error ? `；错误：${active.error}` : ''}
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                {canManage && active.status === 'running' ? <button type="button" className="btn btn-ghost" onClick={() => void act('pause')}>暂停</button> : null}
                {canManage && (active.status === 'paused' || active.status === 'interrupted') ? <button type="button" className="btn btn-ghost" onClick={() => void act('resume')}>恢复</button> : null}
                {canManage && ACTIVE.has(active.status) || active.status === 'paused' ? (
                  <button type="button" className="btn btn-danger" onClick={() => void act('cancel')} disabled={!canManage}>取消</button>
                ) : null}
                {['completed', 'paused', 'failed'].includes(active.status) ? (
                  <>
                    <DeliverableSelect deliverables={deliverables} value={deliverableId} onChange={setDeliverableId} />
                    <button type="button" className="btn btn-ghost" onClick={() => void saveArtifact()}>保存为交付物</button>
                  </>
                ) : null}
              </div>
            </div>

            <ol className="flex-1 space-y-2 overflow-y-auto p-2">
              {active.steps.length === 0 ? <li className="text-slate-400">{ACTIVE.has(active.status) ? '正在生成执行计划…' : '尚无步骤'}</li> : null}
              {active.steps.map((s) => {
                const badge = s.status === 'done' ? 'bg-emerald-50 text-emerald-700' : s.status === 'failed' ? 'bg-amber-50 text-amber-700' : s.status === 'running' ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-500';
                const issues = s.reflection?.issues ?? [];
                return (
                  <li key={s.id} className="rounded border border-slate-200 p-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="font-medium">{s.position + 1}. {s.title}</span>
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${badge}`}>{STEP_LABEL[s.status] ?? s.status}</span>
                          {s.reflection?.takeover ? <span className="rounded-full bg-purple-50 px-1.5 py-0.5 text-[10px] text-purple-700">人工接管</span> : null}
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-500">Agent：{s.agentId}{s.skillId ? ` · Skill：${s.skillId}` : ''}{s.attempts > 1 ? ` · 第 ${s.attempts} 次执行` : ''}</div>
                        <div className="mt-0.5 text-[10px] text-slate-500">{s.objective}</div>
                        {issues.length ? <div className="mt-1 text-[10px] text-amber-700">检查问题：{issues.join('；')}</div> : null}
                      </div>
                      {canManage && active.status === 'paused' && (s.status === 'running' || s.status === 'failed' || s.status === 'pending') ? (
                        <button type="button" className="btn btn-ghost shrink-0 text-[10px]" onClick={() => { setEditing(s.id); setEditText(s.output ?? tokens[s.position] ?? ''); }}>
                          {editing === s.id ? '取消' : '人工接管'}
                        </button>
                      ) : null}
                    </div>
                    {editing === s.id ? (
                      <div className="mt-2">
                        <textarea className="input min-h-[120px] w-full font-mono text-[11px]" value={editText} onChange={(e) => setEditText(e.target.value)} />
                        <button type="button" className="btn btn-primary mt-1" onClick={() => void takeover()}>保存为该步骤成果</button>
                      </div>
                    ) : s.output ? (
                      <details className="mt-1" open>
                        <summary className="cursor-pointer text-[10px] text-slate-500">查看输出（{s.output.length} 字）</summary>
                        <div className="prose-sm mt-1 max-h-64 overflow-y-auto rounded bg-slate-50 p-2">
                          <MarkdownView>{s.output}</MarkdownView>
                        </div>
                      </details>
                    ) : live(s) !== undefined ? (
                      <div className="prose-sm mt-1 max-h-40 overflow-y-auto rounded bg-slate-50 p-2 text-slate-600">
                        <MarkdownView>{live(s) ?? ''}</MarkdownView>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </div>
        ) : (
          <div className="card flex flex-1 items-center justify-center text-slate-400">输入目标后点击「开始编排」，平台将自动规划并逐步执行</div>
        )}
      </div>
    </div>
  );
}

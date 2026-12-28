// 发布任务：服务端异步执行「评测 → 门禁 → 发布」，请求立即返回（202），前端可离开页面、回来后按任务查看进度与结果。
// 任务只保存在进程内（单进程 next start）：服务重启即丢失，进行中的任务不会继续发布，可重新发起。
import type { ContentCatalog } from '@digintel/core';
import { randomUUID } from 'node:crypto';
import { ApiError } from '@/lib/api';
import { loadEvalCaseCounts } from '@/lib/eval-cases';
import { runSkillEval, saveEvalRun } from '@/lib/evals';
import { createDraftRelease, evaluateGate, loadGateConfig, transitionRelease, type EvalSummaryRow, type ReleaseKind } from '@/lib/marketplace';

export type ReleaseJobStatus = 'running' | 'done' | 'failed';
/** eval：评测目录版本（skill）；gate：发布门禁；release：创建发布记录并流转 */
export type ReleaseJobPhase = 'eval' | 'gate' | 'release';

export interface ReleaseJob {
  id: string;
  kind: ReleaseKind;
  capabilityId: string;
  capabilityName: string;
  /** 待发布版本（发起时的目录版本） */
  version: string;
  action: 'publish' | 'gray';
  grayPercent: number;
  status: ReleaseJobStatus;
  phase: ReleaseJobPhase;
  /** 评测进度（skill） */
  casesDone: number;
  casesTotal: number;
  passed: number;
  failed: number;
  avgScore: number | null;
  /** 最近完成的用例名 */
  lastCase: string | null;
  evalRunId: string | null;
  releaseId: string | null;
  error: string | null;
  errorCode: string | null;
  startedAt: string;
  finishedAt: string | null;
  startedByName: string;
}

export interface ReleaseJobInput {
  kind: ReleaseKind;
  capabilityId: string;
  capabilityName: string;
  version: string;
  action: 'publish' | 'gray';
  grayPercent?: number;
  caseNames?: string[];
  notes?: string;
  userId: string;
  startedByName: string;
  /** 发起时已加载的目录与检查结果（避免任务内重复加载） */
  catalog: ContentCatalog;
  issues: { code: string; file: string; message: string }[];
}

export interface ReleaseJobOutcome {
  releaseId: string;
  evalRunId: string | null;
  passed: number;
  failed: number;
  avgScore: number | null;
}

type JobExecutor = (job: ReleaseJob, input: ReleaseJobInput, update: (patch: Partial<ReleaseJob>) => void) => Promise<ReleaseJobOutcome>;

/** 任务表：同一能力同时只允许一个运行中的任务；已完成任务只保留最近 maxFinished 条 */
export function createReleaseJobStore(execute: JobExecutor, maxFinished = 50) {
  const jobs = new Map<string, ReleaseJob>();
  /** 已结束任务的 id，按完成顺序（用于倒序展示与裁剪） */
  const finishedIds: string[] = [];

  const update = (id: string, patch: Partial<ReleaseJob>) => {
    const job = jobs.get(id);
    if (job) Object.assign(job, patch);
  };

  function runningOf(kind: ReleaseKind, capabilityId: string): ReleaseJob | undefined {
    for (const job of jobs.values()) if (job.status === 'running' && job.kind === kind && job.capabilityId === capabilityId) return job;
    return undefined;
  }

  /** 运行中（按发起时间）在前，已结束（按完成时间倒序）在后 */
  function list(): ReleaseJob[] {
    const running = [...jobs.values()].filter((j) => j.status === 'running').sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    const finished = finishedIds.flatMap((id) => jobs.get(id) ?? []).reverse();
    return [...running, ...finished];
  }

  function finish(id: string, patch: Pick<ReleaseJob, 'status'> & Partial<ReleaseJob>) {
    update(id, { ...patch, finishedAt: new Date().toISOString() });
    finishedIds.push(id);
    while (finishedIds.length > maxFinished) {
      const stale = finishedIds.shift();
      if (stale) jobs.delete(stale);
    }
  }

  async function run(job: ReleaseJob, input: ReleaseJobInput) {
    try {
      const outcome = await execute(job, input, (patch) => update(job.id, patch));
      finish(job.id, { status: 'done', ...outcome });
    } catch (err) {
      const api = err instanceof ApiError;
      if (!api) console.error('[release-job] failed', job.id, err);
      finish(job.id, { status: 'failed', error: api ? err.message : '服务器内部错误', errorCode: api ? err.code : 'INTERNAL' });
    }
  }

  /** 发起任务并立即返回；同一能力已有运行中任务时 409 */
  function start(input: ReleaseJobInput): ReleaseJob {
    const running = runningOf(input.kind, input.capabilityId);
    if (running) throw new ApiError(409, 'RELEASE_JOB_RUNNING', `「${input.capabilityName}」已有发布任务进行中，请等待其完成`);
    const job: ReleaseJob = {
      id: randomUUID(),
      kind: input.kind,
      capabilityId: input.capabilityId,
      capabilityName: input.capabilityName,
      version: input.version,
      action: input.action,
      grayPercent: input.grayPercent ?? 0,
      status: 'running',
      phase: input.kind === 'skill' ? 'eval' : 'gate',
      casesDone: 0,
      casesTotal: 0,
      passed: 0,
      failed: 0,
      avgScore: null,
      lastCase: null,
      evalRunId: null,
      releaseId: null,
      error: null,
      errorCode: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      startedByName: input.startedByName,
    };
    jobs.set(job.id, job);
    void run(job, input);
    return job;
  }

  function clearFinished() {
    for (const id of finishedIds) jobs.delete(id);
    finishedIds.length = 0;
  }

  return { start, list, runningOf, clearFinished };
}

/** 任务执行：skill 先评测目录版本（逐例回写进度）并落库，再过门禁、创建发布并流转；agent 直接过门禁 */
export const executeReleaseJob: JobExecutor = async (job, input, update) => {
  const meta = input.kind === 'skill' ? input.catalog.skills.get(input.capabilityId) : input.catalog.agents.get(input.capabilityId);
  if (!meta) throw new ApiError(404, 'CAPABILITY_NOT_FOUND', `${input.kind === 'skill' ? 'Skill' : 'Agent'} 不存在：${input.capabilityId}`);

  let evalRun: EvalSummaryRow | null = null;
  if (input.kind === 'skill') {
    const counts = await loadEvalCaseCounts();
    update({ casesTotal: input.caseNames?.length ?? counts.get(input.capabilityId) ?? 0 });
    let passed = 0;
    let failed = 0;
    const result = await runSkillEval({
      skillId: input.capabilityId,
      caseNames: input.caseNames,
      catalog: input.catalog,
      onCase: (c, i) => {
        if (c.passed) passed += 1;
        else failed += 1;
        update({ casesDone: i + 1, passed, failed, lastCase: c.name });
      },
    });
    const saved = await saveEvalRun(result, input.userId);
    evalRun = { id: saved.id, passed: saved.passed, failed: saved.failed, avgScore: saved.avgScore, skillVersion: saved.skillVersion };
    update({ evalRunId: saved.id, avgScore: saved.avgScore });
  }

  update({ phase: 'gate' });
  const gate = evaluateGate({ kind: input.kind, capabilityId: input.capabilityId, version: meta.version, latestEval: evalRun, issues: input.issues, config: await loadGateConfig() });
  if (!gate.ok) throw new ApiError(422, 'EVAL_GATE_FAILED', gate.reason ?? '发布门禁未通过');

  update({ phase: 'release' });
  const draft = await createDraftRelease({
    kind: input.kind,
    capabilityId: input.capabilityId,
    version: meta.version,
    snapshot: { name: meta.name, description: meta.description, body: meta.body },
    notes: input.notes,
    userId: input.userId,
  });
  const { release } = await transitionRelease({ release: draft, action: job.action, grayPercent: job.grayPercent || undefined, evalRunId: evalRun?.id ?? null, userId: input.userId });
  return { releaseId: release.id, evalRunId: evalRun?.id ?? null, passed: evalRun?.passed ?? 0, failed: evalRun?.failed ?? 0, avgScore: evalRun?.avgScore ?? null };
};

// 进程级单例（挂到 globalThis 以在开发模式 HMR 间保留）
const globalStore = globalThis as unknown as { __releaseJobStore?: ReturnType<typeof createReleaseJobStore> };
const store = (globalStore.__releaseJobStore ??= createReleaseJobStore(executeReleaseJob));

export const startReleaseJob = (input: ReleaseJobInput): ReleaseJob => store.start(input);
export const listReleaseJobs = (): ReleaseJob[] => store.list();
export const clearFinishedReleaseJobs = () => store.clearFinished();

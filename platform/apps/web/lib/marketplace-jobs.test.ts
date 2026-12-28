import { describe, expect, it, vi } from 'vitest';

// 发布任务表的纯逻辑：发起即返回 / 同能力互斥 / 失败保留错误 / 排序与裁剪 / 落库与历史恢复（执行器、评测、注册表与数据库均替身）
vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));
vi.mock('@/lib/evals', () => ({ runSkillEval: vi.fn(), saveEvalRun: vi.fn() }));
vi.mock('@/lib/registry', () => ({ getRegistry: vi.fn() }));

import { ApiError } from '@/lib/api';
import { createReleaseJobStore, type ReleaseJob, type ReleaseJobInput, type ReleaseJobPersistence } from './marketplace-jobs';

const input = (over: Partial<ReleaseJobInput> = {}): ReleaseJobInput => ({
  kind: 'skill',
  capabilityId: 'interview-guide',
  capabilityName: '专家访谈',
  version: '1.2.0',
  action: 'gray',
  userId: 'u1',
  startedByName: '张三',
  catalog: {} as never,
  issues: [],
  ...over,
});
const outcome = { releaseId: 'r1', evalRunId: 'e1', passed: 5, failed: 0, avgScore: 4.2 };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('createReleaseJobStore', () => {
  it('发起后立即返回运行中的任务；执行器进度回写可见，完成后变为 done 并带结果', async () => {
    const seen: string[] = [];
    const store = createReleaseJobStore(async (job, _input, update) => {
      seen.push(job.phase);
      update({ casesTotal: 5, casesDone: 3, passed: 3 });
      seen.push(`${job.casesDone}/${job.casesTotal}`);
      return outcome;
    });
    const job = store.start(input());
    expect(job).toMatchObject({ status: 'running', phase: 'eval', kind: 'skill', version: '1.2.0', action: 'gray', startedByName: '张三' });
    expect(store.runningOf('skill', 'interview-guide')?.id).toBe(job.id);
    await tick();
    expect(seen).toEqual(['eval', '3/5']);
    const done = (await store.list())[0];
    expect(done).toMatchObject({ id: job.id, status: 'done', releaseId: 'r1', evalRunId: 'e1', avgScore: 4.2 });
    expect(done.finishedAt).toBeTruthy();
    expect(store.runningOf('skill', 'interview-guide')).toBeUndefined();
  });

  it('同一能力已有运行中任务时再次发起 → 409；不同能力互不影响', () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const store = createReleaseJobStore(async () => {
      await gate;
      return outcome;
    });
    store.start(input());
    expect(() => store.start(input({ action: 'publish' }))).toThrow(/已有发布任务进行中/);
    try {
      store.start(input());
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect((e as ApiError).code).toBe('RELEASE_JOB_RUNNING');
    }
    expect(store.start(input({ capabilityId: 'other' })).status).toBe('running');
    release();
  });

  it('执行器抛 ApiError → failed 并保留 code / message；其它异常 → INTERNAL', async () => {
    const store = createReleaseJobStore(async () => {
      throw new ApiError(422, 'EVAL_GATE_FAILED', '评测未通过用例 1 条');
    });
    store.start(input());
    await tick();
    expect((await store.list())[0]).toMatchObject({ status: 'failed', errorCode: 'EVAL_GATE_FAILED', error: '评测未通过用例 1 条' });

    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store2 = createReleaseJobStore(async () => {
      throw new Error('boom');
    });
    store2.start(input());
    await tick();
    spy.mockRestore();
    expect((await store2.list())[0]).toMatchObject({ status: 'failed', errorCode: 'INTERNAL', error: '服务器内部错误' });
  });

  it('list：运行中在前，已结束按完成顺序倒序；只保留最近 N 条已结束；clearFinished 仅清除已结束', async () => {
    const store = createReleaseJobStore(async () => outcome, 2);
    for (const id of ['a', 'b', 'c']) {
      store.start(input({ capabilityId: id }));
      await tick();
    }
    expect((await store.list()).map((j) => j.capabilityId)).toEqual(['c', 'b']);

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = createReleaseJobStore(
      async (_job, i) => {
        if (i.capabilityId === 'y') await gate;
        return outcome;
      },
      2,
    );
    slow.start(input({ capabilityId: 'x' }));
    await tick();
    slow.start(input({ capabilityId: 'y' }));
    expect((await slow.list()).map((j) => j.capabilityId)).toEqual(['y', 'x']);
    await slow.clearFinished();
    expect((await slow.list()).map((j) => j.capabilityId)).toEqual(['y']);
    release();
  });

  it('落库：发起即写入，阶段推进写 phase，结束写完整快照；历史任务首次 list 时恢复且中断任务先标记；清空同步删库', async () => {
    const rows = new Map<string, ReleaseJob>();
    const calls: string[] = [];
    const db: ReleaseJobPersistence = {
      async insert(job) {
        calls.push('insert');
        rows.set(job.id, { ...job });
      },
      async update(id, patch) {
        calls.push('startedAt' in patch ? 'update:full' : `update:${patch.phase}`);
        Object.assign(rows.get(id)!, patch);
      },
      async recent(limit) {
        return [...rows.values()].filter((r) => r.status !== 'running').sort((a, b) => b.finishedAt!.localeCompare(a.finishedAt!)).slice(0, limit);
      },
      async deleteFinished() {
        for (const [id, r] of rows) if (r.status !== 'running') rows.delete(id);
      },
      async failInterrupted() {
        calls.push('failInterrupted');
      },
    };
    // 上次进程留下的已完成记录
    rows.set('old', { ...input(), id: 'old', version: '1.0.0', status: 'done', phase: 'release', casesTotal: 0, casesDone: 0, passed: 0, failed: 0, avgScore: null, lastCase: null, evalRunId: null, releaseId: 'r-old', error: null, errorCode: null, grayPercent: 0, startedAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T00:01:00.000Z', startedById: 'u0', startedByName: '李四' });
    const store = createReleaseJobStore(
      async (_job, _i, update) => {
        update({ phase: 'gate', casesDone: 2 });
        return outcome;
      },
      50,
      db,
    );
    const job = store.start(input());
    await tick();
    expect(calls).toEqual(['insert', 'update:gate', 'update:full']);
    expect(rows.get(job.id)).toMatchObject({ status: 'done', phase: 'gate', releaseId: 'r1', casesDone: 2, startedById: 'u1' });
    // 首次 list：标记中断 → 读历史 → 历史在前、本进程完成的在后
    expect((await store.list()).map((j) => j.id)).toEqual([job.id, 'old']);
    expect(calls.at(-1)).toBe('failInterrupted');
    await store.list();
    expect(calls.filter((c) => c === 'failInterrupted')).toHaveLength(1);
    await store.clearFinished();
    expect(await store.list()).toEqual([]);
    expect(rows.size).toBe(0);
  });
});

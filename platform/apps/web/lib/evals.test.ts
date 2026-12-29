import { beforeEach, describe, expect, it, vi } from 'vitest';

// 检索回归的落库编排：运行 → 按命中条目取指纹 → 组装运行戳落库（手动运行与自动重跑共用）；自动重跑在无用例时跳过、失败不抛出（检索 / 指纹 / 数据库均替身）
const { runRetrievalEval, loadRetrievalFingerprints, loadRetrievalCases, evalRunCreate, isRetrievalRunStale } = vi.hoisted(() => ({ runRetrievalEval: vi.fn(), loadRetrievalFingerprints: vi.fn(), loadRetrievalCases: vi.fn(), evalRunCreate: vi.fn(), isRetrievalRunStale: vi.fn() }));
vi.mock('@digintel/db', () => ({ prisma: { evalRun: { create: evalRunCreate } }, Prisma: {} }));
vi.mock('@digintel/eval', async (importOriginal) => ({ ...(await importOriginal<typeof import('@digintel/eval')>()), loadRetrievalCases }));
vi.mock('@/lib/eval-cases', () => ({ evalCasesDir: () => '', retrievalCasesDir: () => 'retrieval-cases', loadEvalCaseCounts: vi.fn() }));
vi.mock('@/lib/kb/retrieval-eval', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/kb/retrieval-eval')>()), runRetrievalEval }));
vi.mock('@/lib/marketplace', () => ({ loadRetrievalFingerprints, loadRetrievalGateInput: vi.fn(async () => ({ latest: null, caseCount: 1, fingerprint: 'cfgfp', corpusFingerprint: 'kbfp' })), isRetrievalRunStale }));
vi.mock('@/lib/registry', () => ({ getRegistry: vi.fn() }));
vi.mock('@/lib/llm/providers', () => ({ isTransientLlmError: vi.fn(), streamChat: vi.fn() }));

import { rerunRetrievalEval, runAndSaveRetrievalEval } from './evals';

const cases = [{ name: 'c1', query: '数据治理组织', expectTitles: ['数据治理体系建设'], excludeTitles: [] }];
const summary = { total: 1, passed: 1, failed: 0, avgScore: 5, results: [{ name: 'c1', query: '数据治理组织', passed: true, expect: [{ title: '数据治理体系建设', rank: 1 }], unexpected: [], hits: [{ id: 'a', title: '数据治理体系建设', source: 'skill:x', kind: 'methodology', score: 4 }], latencyMs: 1 }] };
const created = { id: 'r1', passed: 1, failed: 0, avgScore: 5, results: summary.results, createdAt: new Date('2026-12-29T00:00:00Z') };

beforeEach(() => {
  runRetrievalEval.mockReset();
  loadRetrievalFingerprints.mockReset();
  loadRetrievalCases.mockReset();
  evalRunCreate.mockReset();
  isRetrievalRunStale.mockReset();
});

describe('runAndSaveRetrievalEval', () => {
  it('运行后按命中条目取当前指纹，组装 cfg|kb 运行戳落库并返回序列化记录', async () => {
    runRetrievalEval.mockResolvedValue(summary);
    loadRetrievalFingerprints.mockResolvedValue({ fingerprint: 'cfgfp', corpusFingerprint: 'kbfp' });
    evalRunCreate.mockResolvedValue(created);
    const run = await runAndSaveRetrievalEval(cases);
    expect(runRetrievalEval).toHaveBeenCalledWith(cases, { signal: undefined });
    expect(loadRetrievalFingerprints).toHaveBeenCalledWith(['a']);
    expect(evalRunCreate).toHaveBeenCalledWith({ data: { skillId: 'retrieval', skillVersion: 'cfg:cfgfp|kb:kbfp', model: 'keyword', passed: 1, failed: 0, avgScore: 5, results: summary.results } });
    expect(run).toEqual({ id: 'r1', passed: 1, failed: 0, avgScore: 5, results: summary.results, createdAt: '2026-12-29T00:00:00.000Z' });
  });
});

describe('rerunRetrievalEval', () => {
  it('无用例时跳过，不运行、不落库', async () => {
    loadRetrievalCases.mockResolvedValue([]);
    expect(await rerunRetrievalEval()).toEqual({ status: 'skipped' });
    expect(runRetrievalEval).not.toHaveBeenCalled();
    expect(evalRunCreate).not.toHaveBeenCalled();
  });

  it('有用例时运行全部用例并落库', async () => {
    loadRetrievalCases.mockResolvedValue(cases);
    runRetrievalEval.mockResolvedValue(summary);
    loadRetrievalFingerprints.mockResolvedValue({ fingerprint: 'cfgfp', corpusFingerprint: 'kbfp' });
    evalRunCreate.mockResolvedValue(created);
    expect(await rerunRetrievalEval()).toEqual({ status: 'done', run: { id: 'r1', passed: 1, failed: 0, avgScore: 5, results: summary.results, createdAt: '2026-12-29T00:00:00.000Z' } });
  });

  it('启动索引：知识无变化且最近一次运行未过期 → unchanged，不运行、不落库；知识有变化或运行已过期 → 仍然重跑', async () => {
    loadRetrievalCases.mockResolvedValue(cases);
    isRetrievalRunStale.mockReturnValue(false);
    expect(await rerunRetrievalEval({ knowledgeChanged: false })).toEqual({ status: 'unchanged' });
    expect(runRetrievalEval).not.toHaveBeenCalled();
    isRetrievalRunStale.mockReturnValue(true);
    runRetrievalEval.mockResolvedValue(summary);
    loadRetrievalFingerprints.mockResolvedValue({ fingerprint: 'cfgfp', corpusFingerprint: 'kbfp' });
    evalRunCreate.mockResolvedValue(created);
    expect((await rerunRetrievalEval({ knowledgeChanged: false })).status).toBe('done');
    expect((await rerunRetrievalEval({ knowledgeChanged: true })).status).toBe('done');
    expect(isRetrievalRunStale).toHaveBeenCalledTimes(2);
  });

  it('运行或落库失败不抛出，返回 error 与原因', async () => {
    loadRetrievalCases.mockResolvedValue(cases);
    runRetrievalEval.mockRejectedValue(new Error('数据库不可用'));
    expect(await rerunRetrievalEval()).toEqual({ status: 'error', error: '数据库不可用' });
    evalRunCreate.mockRejectedValue('落库失败');
    runRetrievalEval.mockResolvedValue(summary);
    loadRetrievalFingerprints.mockResolvedValue({ fingerprint: 'cfgfp', corpusFingerprint: 'kbfp' });
    expect(await rerunRetrievalEval()).toEqual({ status: 'error', error: '落库失败' });
  });
});

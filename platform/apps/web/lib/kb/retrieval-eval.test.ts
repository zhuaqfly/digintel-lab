import { beforeEach, describe, expect, it, vi } from 'vitest';

// 检索回归的编排：逐条调用全局检索 → 判定 → 聚合（searchKnowledge 通过 mock 模拟）
const { searchKnowledge } = vi.hoisted(() => ({ searchKnowledge: vi.fn() }));
vi.mock('./search', () => ({ searchKnowledge }));

import { RETRIEVAL_EVAL_ID, runRetrievalEval, serializeRetrievalRun } from './retrieval-eval';

beforeEach(() => searchKnowledge.mockReset());

describe('runRetrievalEval', () => {
  it('每条用例按问题在全局范围检索一次，结果只保留判定与展示字段，并回调逐例结果', async () => {
    const knowledgeHit = { id: 'a', chunkId: 'c1', title: '数据治理体系建设', source: 'skill:data-governance', kind: 'methodology', domainId: 'data-governance', snippet: '……', score: 4.2 };
    searchKnowledge.mockResolvedValueOnce([knowledgeHit]).mockResolvedValueOnce([]);
    const onCase = vi.fn();
    const summary = await runRetrievalEval(
      [
        { name: '命中', query: '数据治理组织', expectTitles: ['数据治理体系建设'], excludeTitles: [] },
        { name: '未命中', query: 'DCMM', expectTitles: ['DCMM'], excludeTitles: [] },
      ],
      { onCase },
    );
    expect(searchKnowledge.mock.calls.map((c) => c[0])).toEqual([{ query: '数据治理组织' }, { query: 'DCMM' }]);
    expect(summary).toMatchObject({ total: 2, passed: 1, failed: 1, avgScore: 2.5 });
    expect(summary.results[0].hits).toEqual([{ id: 'a', title: '数据治理体系建设', source: 'skill:data-governance', kind: 'methodology', score: 4.2 }]);
    expect(summary.results[1].expect).toEqual([{ title: 'DCMM', rank: null }]);
    expect(onCase.mock.calls.map((c) => c[0].name)).toEqual(['命中', '未命中']);
    expect(onCase.mock.calls.map((c) => c[1])).toEqual([0, 1]);
  });

  it('序列化运行记录：results 原样、时间转 ISO 字符串', () => {
    const results = [{ name: 'x', query: 'q', passed: true, expect: [{ title: 't', rank: 1 }], unexpected: [], hits: [], latencyMs: 1 }];
    const row = serializeRetrievalRun({ id: 'r1', passed: 1, failed: 0, avgScore: 5, results, createdAt: new Date('2026-12-28T00:00:00Z') });
    expect(row).toEqual({ id: 'r1', passed: 1, failed: 0, avgScore: 5, results, createdAt: '2026-12-28T00:00:00.000Z' });
    expect(serializeRetrievalRun({ id: 'r2', passed: 0, failed: 0, avgScore: 0, results: null, createdAt: new Date(0) }).results).toEqual([]);
    expect(RETRIEVAL_EVAL_ID).toBe('retrieval');
  });
});

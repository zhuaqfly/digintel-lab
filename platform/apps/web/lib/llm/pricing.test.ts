import { afterEach, describe, expect, it } from 'vitest';
import { aggregateUsage, estimateCost, priceOf, purposeOf, type UsageRow } from '@/lib/llm/pricing';

describe('estimateCost', () => {
  it('按每百万 token 单价计算', () => {
    expect(estimateCost('volcengine/glm-5.4', { promptTokens: 1_000_000, completionTokens: 1_000_000 })).toBe(32);
    expect(estimateCost('volcengine/glm-5.4', { promptTokens: 1000, completionTokens: 500 })).toBeCloseTo(0.02);
  });

  it('mock 不计费；未知模型 → null；短名匹配', () => {
    expect(estimateCost('mock', { promptTokens: 9999, completionTokens: 9999 })).toBe(0);
    expect(priceOf('unknown-model')).toBeNull();
    expect(priceOf('glm-5.4')?.currency).toBe('CNY');
  });

  it('环境变量覆盖优先', () => {
    process.env.LLM_PRICE_PROMPT_PER_MTOK = '2';
    process.env.LLM_PRICE_COMPLETION_PER_MTOK = '6';
    try {
      expect(estimateCost('whatever', { promptTokens: 1_000_000, completionTokens: 0 })).toBe(2);
      expect(estimateCost('whatever', { promptTokens: 0, completionTokens: 1_000_000 })).toBe(6);
    } finally {
      delete process.env.LLM_PRICE_PROMPT_PER_MTOK;
      delete process.env.LLM_PRICE_COMPLETION_PER_MTOK;
    }
  });
});

describe('aggregateUsage', () => {
  afterEach(() => {
    delete process.env.TZ;
  });

  const rows: UsageRow[] = [
    { id: '1', userId: 'u1', userName: '张三', model: 'm-a', promptTokens: 100, completionTokens: 50, cost: 0.01, latencyMs: 100, conversationId: 'c1', purpose: null, skillId: null, createdAt: new Date('2026-12-15T10:00:00+08:00') },
    { id: '2', userId: 'u1', userName: '张三', model: 'm-a', promptTokens: 200, completionTokens: 100, cost: 0.02, latencyMs: 300, conversationId: null, purpose: null, skillId: null, createdAt: new Date('2026-12-15T20:00:00+08:00') },
    { id: '3', userId: 'u2', userName: '李四', model: 'm-b', promptTokens: 300, completionTokens: 300, cost: null, latencyMs: 200, conversationId: 'c2', purpose: null, skillId: null, createdAt: new Date('2026-12-14T10:00:00+08:00') },
    { id: '4', userId: 'u2', userName: '李四', model: 'm-b', promptTokens: 10, completionTokens: 10, cost: null, latencyMs: 20, conversationId: null, purpose: 'orchestration', skillId: null, createdAt: new Date('2026-12-14T10:00:00+08:00') },
    { id: '5', userId: 'u2', userName: '李四', model: 'm-b', promptTokens: 10, completionTokens: 10, cost: null, latencyMs: 20, conversationId: 'c9', purpose: 'eval', skillId: 'maturity-assessment', createdAt: new Date('2026-12-14T10:00:00+08:00') },
    { id: '6', userId: 'u2', userName: '李四', model: 'm-b', promptTokens: 10, completionTokens: 10, cost: null, latencyMs: 20, conversationId: null, purpose: 'weird', skillId: null, createdAt: new Date('2026-12-14T10:00:00+08:00') },
  ];

  it('按日 / 用户 / 模型汇总，cost 为 null 按 0 计', () => {
    const a = aggregateUsage(rows, 'Asia/Shanghai');
    expect(a.total).toMatchObject({ requests: 6, promptTokens: 630, completionTokens: 480, cost: 0.03 });
    expect(a.byDay.map((d) => [d.date, d.requests, d.cost])).toEqual([
      ['2026-12-14', 4, 0],
      ['2026-12-15', 2, 0.03],
    ]);
    expect(a.byUser).toEqual([
      { userId: 'u1', name: '张三', requests: 2, cost: 0.03 },
      { userId: 'u2', name: '李四', requests: 4, cost: 0 },
    ]);
    expect(a.byModel.map((m) => [m.model, m.requests])).toEqual([
      ['m-a', 2],
      ['m-b', 4],
    ]);
  });

  it('按用途汇总：purpose 优先，旧记录按 conversationId 回退，未知值归入其他；向量化为独立用途', () => {
    const a = aggregateUsage(rows, 'Asia/Shanghai');
    expect(a.byPurpose).toEqual({ chat: 2, eval: 2, orchestration: 1, extract: 0, embedding: 0, other: 1 });
    expect(purposeOf('extract', null)).toBe('extract');
    expect(purposeOf('embedding', 'c1')).toBe('embedding');
    expect(aggregateUsage([{ ...rows[0], purpose: 'embedding', conversationId: null }], 'Asia/Shanghai').byPurpose.embedding).toBe(1);
    // 按 Skill：仅 skillId 非空的记录；cost 为 null 按 0 计
    expect(a.bySkill).toEqual([{ skillId: 'maturity-assessment', requests: 1, promptTokens: 10, completionTokens: 10, cost: 0 }]);
  });

  it('空记录 → 全零汇总', () => {
    expect(aggregateUsage([], 'Asia/Shanghai').total).toMatchObject({ requests: 0, promptTokens: 0, completionTokens: 0, cost: 0 });
  });
});

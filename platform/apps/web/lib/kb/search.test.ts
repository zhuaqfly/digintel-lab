import { beforeEach, describe, expect, it, vi } from 'vitest';

// 知识检索排序：标题加权 / 同义词扩展 / 向量混合（数据库与 embedding 网关通过 mock 模拟）
const { chunkFindMany, settingFindMany, queryRaw } = vi.hoisted(() => ({ chunkFindMany: vi.fn(), settingFindMany: vi.fn(), queryRaw: vi.fn() }));
vi.mock('@digintel/db', () => ({ prisma: { knowledgeChunk: { findMany: chunkFindMany }, appSetting: { findMany: settingFindMany }, $queryRaw: queryRaw }, Prisma: {} }));
const { loadEmbeddingConfig, embedWithUsage } = vi.hoisted(() => ({ loadEmbeddingConfig: vi.fn(), embedWithUsage: vi.fn() }));
vi.mock('@/lib/llm/embeddings', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/llm/embeddings')>()), loadEmbeddingConfig, embedWithUsage }));

import { invalidateSettings } from '@/lib/settings';
import { mergeHybridScores, searchKnowledge, termsFor } from './search';

const item = (id: string, title: string, kind = 'doc') => ({ id, title, source: '资料', kind, domainId: null });
const chunk = (id: string, text: string, it: ReturnType<typeof item>) => ({ id, seq: 0, text, item: it });
const embConfig = { model: 'emb-1', baseUrl: 'https://emb.example.com/v1', apiKey: 'k' };
const queryVector = { vectors: [[0.1, 0.2]], promptTokens: 10 };

beforeEach(() => {
  invalidateSettings();
  chunkFindMany.mockReset();
  settingFindMany.mockReset();
  settingFindMany.mockResolvedValue([]);
  queryRaw.mockReset();
  loadEmbeddingConfig.mockReset();
  embedWithUsage.mockReset();
});

describe('searchKnowledge', () => {
  it('标题命中加权：仅标题含关键词的条目也进入结果，并排在正文弱命中之前', async () => {
    chunkFindMany.mockResolvedValue([
      chunk('c1', '本段只介绍数据治理的整体框架。', item('a', '数据标准覆盖率说明')),
      chunk('c2', '本段提到覆盖的相关内容。', item('b', '其他主题')),
    ]);
    const hits = await searchKnowledge({ query: '覆盖率', topK: 5 });
    expect(hits.map((h) => h.id)).toEqual(['a', 'b']);
    // a：标题命中「覆盖率」(2) + 2-gram「覆盖」「盖率」(0.4 × 2) → 2.8 × 1.5；b：正文仅 2-gram「覆盖」
    expect(hits[0].score).toBeCloseTo(4.2);
    expect(hits[1].score).toBeCloseTo(0.4);
  });

  it('同义词扩展：命中标准词时同时按同义词预筛与计分，摘要定位到同义词', async () => {
    settingFindMany.mockResolvedValue([{ key: 'knowledge', value: { topK: 5, synonyms: ['覆盖率:达标率'] } }]);
    chunkFindMany.mockResolvedValue([chunk('c1', '本段提到达标率为 62%。', item('a', '其他主题'))]);
    const hits = await searchKnowledge({ query: '覆盖率' });
    const where = chunkFindMany.mock.calls[0][0].where as { OR: { text: { contains: string } }[] };
    expect(where.OR.some((c) => c.text.contains === '达标率')).toBe(true);
    expect(hits).toHaveLength(1);
    // 「覆盖率」权重 2 × 0.8
    expect(hits[0].score).toBeCloseTo(1.6);
    expect(hits[0].snippet).toContain('达标率');
    // 检索测试接口回显的检索词 = 查询词 + 同义词
    expect(termsFor('覆盖率', ['覆盖率:达标率']).map((t) => t.term)).toEqual(['覆盖率', '覆盖', '盖率', '达标率']);
    expect(termsFor('', ['覆盖率:达标率'])).toEqual([]);
  });

  it('条目类型加权：同等内容按类型系数排序，未知类型按 1', async () => {
    settingFindMany.mockResolvedValue([{ key: 'knowledge', value: { topK: 5, kindWeights: { industry: 1.5 } } }]);
    chunkFindMany.mockResolvedValue([
      chunk('c1', '本段提到覆盖率。', item('a', '其他主题', 'methodology')),
      chunk('c2', '本段提到覆盖率。', item('b', '其他主题', 'industry')),
      chunk('c3', '本段提到覆盖率。', item('c', '其他主题')),
    ]);
    const hits = await searchKnowledge({ query: '覆盖率' });
    expect(hits.map((h) => h.id)).toEqual(['b', 'a', 'c']);
    expect(hits[0].score / hits[1].score).toBeCloseTo(1.5 / 1.1);
    expect(hits[1].score / hits[2].score).toBeCloseTo(1.1);
  });
});

describe('searchKnowledge 向量混合', () => {
  it('未配置 embedding 模型（默认向量权重 0.5）→ 与纯关键词完全一致：不向量化查询、不走向量 SQL', async () => {
    loadEmbeddingConfig.mockResolvedValue(null);
    chunkFindMany.mockResolvedValue([chunk('c1', '本段提到覆盖率。', item('a', '其他主题'))]);
    const hits = await searchKnowledge({ query: '覆盖率' });
    expect(hits.map((h) => h.id)).toEqual(['a']);
    expect(hits[0].score).toBeCloseTo(2.8);
    expect(hits[0].parts).toBeUndefined();
    expect(loadEmbeddingConfig).toHaveBeenCalledTimes(1);
    expect(embedWithUsage).not.toHaveBeenCalled();
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('向量权重为 0 → 仅关键词，即使已配置模型也不向量化', async () => {
    settingFindMany.mockResolvedValue([{ key: 'knowledge', value: { topK: 5, vectorWeight: 0 } }]);
    chunkFindMany.mockResolvedValue([chunk('c1', '本段提到覆盖率。', item('a', '其他主题'))]);
    const hits = await searchKnowledge({ query: '覆盖率' });
    expect(hits[0].score).toBeCloseTo(2.8);
    expect(loadEmbeddingConfig).not.toHaveBeenCalled();
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('混合：两侧得分各自按最高分归一化后按权重融合；两侧都有的条目沿用关键词命中摘要，仅向量命中的条目取自向量候选', async () => {
    settingFindMany.mockResolvedValue([{ key: 'knowledge', value: { topK: 5 } }]);
    loadEmbeddingConfig.mockResolvedValue(embConfig);
    embedWithUsage.mockResolvedValue(queryVector);
    chunkFindMany.mockResolvedValue([
      chunk('c1', '本段提到覆盖率。', item('a', '其他主题')),
      chunk('c2', '本段提到覆盖的相关内容。', item('b', '其他主题')),
    ]);
    // 向量候选（已含类型加权 1）：c 最相似 0.9，a 0.45
    queryRaw.mockResolvedValue([
      { id: 'c3', text: '数据标准覆盖率 = 已定义数据标准数 / 应定义数据标准数', itemId: 'c', title: '数据标准覆盖率', source: 'file:x', kind: 'methodology', domainId: null, similarity: 0.9 },
      { id: 'c1', text: '本段提到覆盖率。', itemId: 'a', title: '其他主题', source: 'file:x', kind: 'methodology', domainId: null, similarity: 0.45 },
    ]);
    const hits = await searchKnowledge({ query: '覆盖率' });
    expect(embedWithUsage).toHaveBeenCalledWith(embConfig, ['覆盖率']);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(hits.map((h) => h.id)).toEqual(['a', 'c', 'b']);
    // a：0.5 × 1（关键词最高 2.8）+ 0.5 × (0.45 / 0.9) = 0.75；c：仅向量 0.5 × 1；b：仅关键词 0.5 × (0.4 / 2.8)
    expect(hits[0].score).toBeCloseTo(0.75, 3);
    expect(hits[1].score).toBeCloseTo(0.5, 3);
    expect(hits[2].score).toBeCloseTo(0.0714, 3);
    expect(hits[0].snippet).toBe('本段提到覆盖率。');
    expect(hits[1].title).toBe('数据标准覆盖率');
    expect(hits[1].snippet).toContain('数据标准覆盖率');
    // 得分拆解：两侧都有的条目给出两侧原始得分（向量侧含方法论类型加权 1.1：0.45 → 0.495），只在一侧出现的条目另一侧为 null
    expect(hits.map((h) => h.parts)).toEqual([
      { keyword: 2.8, vector: 0.495 },
      { keyword: null, vector: 0.99 },
      { keyword: 0.4, vector: null },
    ]);
  });

  it('查询向量化失败 → 退回关键词原始得分，且只告警一次', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      settingFindMany.mockResolvedValue([{ key: 'knowledge', value: { topK: 5 } }]);
      loadEmbeddingConfig.mockResolvedValue(embConfig);
      embedWithUsage.mockRejectedValue(new Error('embeddings 返回 503'));
      chunkFindMany.mockResolvedValue([chunk('c1', '本段提到覆盖率。', item('a', '其他主题'))]);
      const hits = await searchKnowledge({ query: '覆盖率' });
      expect(hits.map((h) => h.id)).toEqual(['a']);
      expect(hits[0].score).toBeCloseTo(2.8);
      expect(queryRaw).not.toHaveBeenCalled();
      await searchKnowledge({ query: '覆盖率' });
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('mergeHybridScores：各侧最高分归一化为 1；权重 1 → 仅向量，权重 0 → 仅关键词；一侧为空时该侧贡献 0', () => {
    const kw = [
      { id: 'a', score: 4 },
      { id: 'b', score: 1 },
    ];
    const vec = [
      { id: 'b', score: 0.8 },
      { id: 'c', score: 0.4 },
    ];
    const m = mergeHybridScores(kw, vec, 0.5);
    expect(m.get('a')).toBeCloseTo(0.5);
    expect(m.get('b')).toBeCloseTo(0.5 * 0.25 + 0.5);
    expect(m.get('c')).toBeCloseTo(0.25);
    expect(mergeHybridScores(kw, vec, 1).get('a')).toBe(0);
    expect(mergeHybridScores(kw, vec, 0).get('c')).toBe(0);
    expect([...mergeHybridScores(kw, [], 0.5).entries()]).toEqual([
      ['a', 0.5],
      ['b', 0.125],
    ]);
    expect(mergeHybridScores([], vec, 0.5).get('b')).toBe(0.5);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

// 知识检索排序：标题加权 / 同义词扩展（数据库通过 mock 模拟）
const { chunkFindMany, settingFindMany } = vi.hoisted(() => ({ chunkFindMany: vi.fn(), settingFindMany: vi.fn() }));
vi.mock('@digintel/db', () => ({ prisma: { knowledgeChunk: { findMany: chunkFindMany }, appSetting: { findMany: settingFindMany } }, Prisma: {} }));

import { invalidateSettings } from '@/lib/settings';
import { searchKnowledge, termsFor } from './search';

const item = (id: string, title: string, kind = 'doc') => ({ id, title, source: '资料', kind, domainId: null });
const chunk = (id: string, text: string, it: ReturnType<typeof item>) => ({ id, seq: 0, text, item: it });

beforeEach(() => {
  invalidateSettings();
  chunkFindMany.mockReset();
  settingFindMany.mockReset();
  settingFindMany.mockResolvedValue([]);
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

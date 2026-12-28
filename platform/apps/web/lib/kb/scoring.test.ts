import { describe, expect, it } from 'vitest';
import { queryTerms, scoreText } from './scoring';

describe('queryTerms / scoreText', () => {
  it('长句也拆出 2-gram，自然语言提问能命中资料', () => {
    const terms = queryTerms('访谈纪要里提到的数据标准覆盖率和并表周期分别是多少？');
    expect(terms.some((t) => t.term === '并表')).toBe(true);
    expect(terms.some((t) => t.term === '覆盖')).toBe(true);
    // 长句整体不会出现在资料里，但 2-gram 命中后得分应大于 0
    expect(scoreText('月度并表周期为 7 天，数据标准覆盖率为 62%。', terms)).toBeGreaterThan(0);
  });

  it('英文与数字词权重为 1，中文整段权重为 2', () => {
    const terms = queryTerms('DCMM 评估');
    expect(terms.find((t) => t.term === 'dcmm')?.weight).toBe(1);
    expect(terms.find((t) => t.term === '评估')?.weight).toBe(2);
  });
});

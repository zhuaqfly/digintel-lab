import { describe, expect, it } from 'vitest';
import { expandTerms, parseSynonyms, queryTerms, scoreText } from './scoring';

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

describe('parseSynonyms / expandTerms', () => {
  it('解析「标准词:同义词」行：中英文冒号 / 逗号均可，小写去重，同一标准词多行合并，格式错误的行忽略', () => {
    const map = parseSynonyms(['覆盖率:达标率,合规率,达标率', '指标：KPI，metric', '覆盖率:补充词', '无冒号行', ':空标准词', '覆盖率:']);
    expect(map.get('覆盖率')).toEqual(['达标率', '合规率', '补充词']);
    expect(map.get('指标')).toEqual(['kpi', 'metric']);
    expect(map.size).toBe(2);
    expect(parseSynonyms([]).size).toBe(0);
  });

  it('整词命中标准词 → 同义词权重 × 0.8；长中文段包含标准词 → 按 2-gram 权重追加；同义词不重复、不连锁扩展；无同义词表原样返回', () => {
    const syns = parseSynonyms(['dcmm:成熟度', '评估:评价,成熟度,测评', '覆盖率:达标率', '测评:二次扩展']);
    const terms = expandTerms(queryTerms('DCMM 评估 数据标准覆盖率'), syns);
    expect(terms.find((t) => t.term === '成熟度')?.weight).toBeCloseTo(0.8);
    expect(terms.find((t) => t.term === '评价')?.weight).toBeCloseTo(1.6);
    expect(terms.find((t) => t.term === '达标率')?.weight).toBeCloseTo(0.32);
    expect(terms.filter((t) => t.term === '成熟度')).toHaveLength(1);
    expect(terms.some((t) => t.term === '二次扩展')).toBe(false);
    expect(terms.map((t) => t.term)).toEqual(expect.arrayContaining(['dcmm', '评估', '数据标准覆盖率']));
    const base = queryTerms('覆盖率');
    expect(expandTerms(base, new Map())).toBe(base);
  });
});

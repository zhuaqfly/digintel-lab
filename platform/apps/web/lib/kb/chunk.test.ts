import { describe, expect, it } from 'vitest';
import { chunkText, snippetOf, windowAround } from './chunk';

describe('chunkText', () => {
  it('按段落聚合并受 maxChars 约束', () => {
    const text = Array.from({ length: 20 }, (_, i) => `第${i + 1}段：${'内容'.repeat(40)}`).join('\n\n');
    const chunks = chunkText(text, { maxChars: 600, overlap: 50 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(600 + 100); // 标题/段落拼接允许少量超出
  });

  it('标题前强制分块，便于检索命中章节', () => {
    const text = `# 一\n\n${'甲'.repeat(200)}\n\n## 二\n\n${'乙'.repeat(200)}`;
    const chunks = chunkText(text, { maxChars: 1000, overlap: 0 });
    expect(chunks.length).toBe(2);
    expect(chunks[0].startsWith('# 一')).toBe(true);
    expect(chunks[1].startsWith('## 二')).toBe(true);
  });

  it('超长段落按句子切分并带重叠', () => {
    const text = Array.from({ length: 60 }, (_, i) => `第${i + 1}句。`).join('');
    const chunks = chunkText(text, { maxChars: 120, overlap: 20 });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0].length).toBeLessThanOrEqual(120);
  });

  it('空文本返回空数组', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText('   \n\n  ')).toEqual([]);
  });

  it('snippetOf 去掉 Markdown 标记并截断', () => {
    const s = snippetOf('# 标题\n\n**正文** | 表格 | 单元格 |', 10);
    expect(s).not.toMatch(/[#*|]/);
    expect(s.length).toBeLessThanOrEqual(11);
  });

  it('windowAround 围绕命中词截取，命中内容不被截掉', () => {
    const head = '背景介绍。'.repeat(120);
    const text = `${head}月度并表周期为 7 天，其中 3 天用于手工核对。${'尾部说明。'.repeat(200)}`;
    const s = windowAround(text, [{ term: '并表周期' }], 200);
    expect(s).toContain('并表周期为 7 天');
    expect(s.length).toBeLessThanOrEqual(200);
    expect(s.startsWith('背景介绍')).toBe(false);
    expect(windowAround('abc def', [{ term: 'zzz' }], 10)).toBe('abc def');
  });

  it('windowAround 选取命中最密集的窗口而非首个命中；文本短于窗口时整段返回', () => {
    const dense = '覆盖率 62%，覆盖率达标，覆盖率同比提升。';
    const text = '覆盖。' + '无关内容。'.repeat(40) + dense + '尾部说明。'.repeat(40);
    const s = windowAround(text, [{ term: '覆盖' }, { term: '覆盖率' }], 60);
    expect(s).toContain(dense);
    expect(s.length).toBeLessThanOrEqual(60);
    const short = '前言。'.repeat(30) + '结论：并表周期 7 天';
    expect(windowAround(short, [{ term: '并表周期' }], 120)).toBe(short);
  });
});

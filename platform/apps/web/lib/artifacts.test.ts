// 交付物：Markdown → IR → markdown / docx / pptx / xlsx
import { describe, expect, it } from 'vitest';
import { deckFromReport, parseDeliverableIR, sheetName, workbookFromAssessments, workbookFromIR } from '@digintel/ir';
import { renderDocx, renderPptx, renderXlsx } from '@digintel/renderers';
import type { Message } from '@digintel/db';
import { irFromMarkdown, irFromMessages, renderIrToMarkdown } from '@/lib/artifacts';

/** renderPptx 会重新打包为 DEFLATE，XML 不能直接在字节里查找，先解压 */
async function unzip(buf: Buffer) {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(buf);
  const text = (await Promise.all(Object.values(zip.files).map((f) => f.async('string')))).join('\n');
  return { zip, text };
}

const SAMPLE = `## 一、现状分析
企业当前数据分散在多个系统。
缺乏统一的数据标准。

- 数据质量参差不齐
- 缺少数据Owner机制

| 维度 | 现状 | 目标 |
| --- | --- | --- |
| 完整性 | 80% | 95% |
| 及时性 | 1天 | 实时 |

### 1.1 关键发现
主数据重复率超过 30%。

## 二、改进建议
建立数据治理组织。`;

describe('irFromMarkdown', () => {
  it('解析标题层级、段落、列表与表格', () => {
    const ir = irFromMarkdown('数据治理评估报告', SAMPLE, { client: '某集团', date: '2026-12-16' }, [{ kind: 'document', ref: 'doc-1', label: '访谈纪要' }]);
    expect(ir.title).toBe('数据治理评估报告');
    expect(ir.meta?.client).toBe('某集团');
    expect(ir.sources).toEqual([{ kind: 'document', ref: 'doc-1', label: '访谈纪要' }]);
    expect(ir.sections.map((s) => s.heading)).toEqual(['一、现状分析', '二、改进建议']);

    const s1 = ir.sections[0];
    expect(s1.paragraphs).toEqual(['企业当前数据分散在多个系统。缺乏统一的数据标准。']);
    expect(s1.bullets).toEqual(['数据质量参差不齐', '缺少数据Owner机制']);
    expect(s1.tables[0].headers).toEqual(['维度', '现状', '目标']);
    expect(s1.tables[0].rows).toEqual([
      ['完整性', '80%', '95%'],
      ['及时性', '1天', '实时'],
    ]);
    expect(s1.sections[0].heading).toBe('1.1 关键发现');
    expect(s1.sections[0].paragraphs).toEqual(['主数据重复率超过 30%。']);
  });

  it('标题前的内容归入「概述」且不吞掉后续章节；无结构内容归入「结论」', () => {
    const withLead = irFromMarkdown('T', '前置说明\n\n## 正文\n内容');
    expect(withLead.sections.map((s) => s.heading)).toEqual(['概述', '正文']);
    expect(withLead.sections[1].paragraphs).toEqual(['内容']);
    const plain = irFromMarkdown('T', '只有一段话');
    expect(plain.sections).toHaveLength(1);
    expect(plain.sections[0].heading).toBe('结论');
    expect(plain.sections[0].paragraphs[0]).toBe('只有一段话');
  });

  it('相邻行合并为一个段落，空行分段', () => {
    const ir = irFromMarkdown('T', '## A\n第一行\n第二行\n\n第三行');
    expect(ir.sections[0].paragraphs).toEqual(['第一行第二行', '第三行']);
  });
});

describe('irFromMessages', () => {
  const messages = [
    { id: 'u1', role: 'user', content: '请给出评估结论' },
    { id: 'a1', role: 'assistant', content: '## 结论\n整体处于稳健级。' },
    { id: 'u2', role: 'user', content: '补充：请引用访谈' },
    { id: 'a2', role: 'assistant', content: '## 建议\n建立数据标准。' },
  ] as unknown as Message[];

  it('以助手回复为正文，最近 5 条用户消息作为结构化来源', () => {
    const ir = irFromMessages('报告', messages);
    expect(ir.sections.map((s) => s.heading)).toEqual(['结论', '建议']);
    expect(ir.sources).toEqual([
      { kind: 'message', ref: 'u1', label: '用户输入：请给出评估结论' },
      { kind: 'message', ref: 'u2', label: '用户输入：补充：请引用访谈' },
    ]);
  });

  it('没有助手回复时回退为用户消息', () => {
    const onlyUser = [{ id: 'u9', role: 'user', content: '## 草稿\n用户整理的要点' }] as unknown as Message[];
    const ir = irFromMessages('报告', onlyUser);
    expect(ir.sections[0].heading).toBe('草稿');
  });
});

describe('renderers', () => {
  const ir = irFromMarkdown('数据治理评估报告', SAMPLE, { client: '某集团', project: '数据治理项目', stage: 'investigate', date: '2026-12-16' }, ['访谈纪要', { kind: 'knowledge', ref: 'file:knowledge/benchmarks/dcmm', label: 'DCMM 基准' }]);

  it('IR → Markdown 保留标题、列表、表格与元信息', () => {
    const md = renderIrToMarkdown(ir);
    expect(md).toContain('# 数据治理评估报告');
    expect(md).toContain('客户：某集团');
    expect(md).toContain('## 一、现状分析');
    expect(md).toContain('### 1.1 关键发现');
    expect(md).toContain('- 数据质量参差不齐');
    expect(md).toContain('| 维度 | 现状 | 目标 |');
    expect(md).toContain('| 完整性 | 80% | 95% |');
    expect(md).toContain('## 参考资料');
    expect(md).toContain('- 访谈纪要');
    expect(md).toContain('- DCMM 基准（file:knowledge/benchmarks/dcmm）');
  });

  it('IR → docx 生成合法的 OOXML 包（ZIP，PK 头）', async () => {
    const buf = await renderDocx(ir);
    expect(buf.length).toBeGreaterThan(1000);
    expect(buf.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(buf.includes(Buffer.from('word/document.xml'))).toBe(true);
  });
});

describe('交付物工厂：pptx / xlsx', () => {
  const ir = irFromMarkdown('数据治理评估报告', SAMPLE, { client: '某集团', project: '数据治理项目', stage: 'investigate', date: '2026-12-16' });
  const deck = deckFromReport(ir);
  const workbook = workbookFromIR(ir);

  it('deckFromReport：封面 → 目录 → 要点 / 表格页 → 结束页', () => {
    expect(deck.slides[0].type).toBe('cover');
    expect(deck.slides[0]).toMatchObject({ title: '数据治理评估报告' });
    expect(deck.slides[1].type).toBe('agenda');
    if (deck.slides[1].type === 'agenda') expect(deck.slides[1].items).toEqual(['一、现状分析', '二、改进建议']);
    const tables = deck.slides.filter((s) => s.type === 'table');
    expect(tables).toHaveLength(1);
    if (tables[0].type === 'table') {
      expect(tables[0].title).toBe('一、现状分析');
      expect(tables[0].table.rows).toHaveLength(2);
    }
    const bullets = deck.slides.filter((s) => s.type === 'bullets');
    expect(bullets.map((b) => (b.type === 'bullets' ? b.title : ''))).toEqual(['一、现状分析', '1.1 关键发现', '二、改进建议']);
    expect(bullets[0].type === 'bullets' && bullets[0].bullets).toContain('数据质量参差不齐');
    expect(bullets[1].type === 'bullets' && bullets[1].bullets).toEqual(['主数据重复率超过 30%。']);
    expect(deck.slides.at(-1)?.type).toBe('closing');
    // 封面元信息由 IR meta 拼接
    expect(deck.slides[0].type === 'cover' && deck.slides[0].meta).toContain('某集团');
  });

  it('workbookFromIR：每个表格一个工作表，名称合法且唯一；无表格时退化为要点表', () => {
    expect(workbook.sheets.map((s) => s.name)).toEqual(['一、现状分析']);
    expect(workbook.sheets[0]).toMatchObject({ columns: ['维度', '现状', '目标'] });
    expect(workbook.sheets[0].rows).toEqual([
      ['完整性', '80%', '95%'],
      ['及时性', '1天', '实时'],
    ]);
    const used = new Set<string>();
    expect(sheetName('a/b:c*d?', used)).toBe('a b c d');
    expect(sheetName('x'.repeat(40), used)).toHaveLength(31);
    expect(sheetName('一、现状分析', used)).toBe('一、现状分析');
    expect(sheetName('一、现状分析', used)).toBe('一、现状分析 (2)');
    const fallback = workbookFromIR(parseDeliverableIR({ title: 'T', sections: [{ heading: '要点', paragraphs: ['p'], bullets: ['b'] }] }));
    expect(fallback.sheets[0]).toMatchObject({ name: '要点', columns: ['章节', '要点'] });
    expect(fallback.sheets[0].rows).toEqual([['要点', 'p'], ['要点', 'b']]);
  });

  it('workbookFromAssessments：维度 / 分数 / 等级 / 状态 / 说明 / 证据数', () => {
    const wb = workbookFromAssessments([{ dimension: '数据治理', score: 3, level: 'L3 流程级', note: 'n', status: 'confirmed', evidenceCount: 2 }]);
    expect(wb.sheets[0].name).toBe('评估结论');
    expect(wb.sheets[0].columns).toEqual(['维度', '分数', '等级', '状态', '说明', '证据数']);
    expect(wb.sheets[0].rows).toEqual([['数据治理', 3, 'L3 流程级', 'confirmed', 'n', 2]]);
  });

  it('IR → pptx：16:9 演示文稿，每页一张 slide，正文页含标题', async () => {
    const buf = await renderPptx(deck);
    expect(buf.subarray(0, 2).toString('latin1')).toBe('PK');
    for (let i = 1; i <= deck.slides.length; i++) expect(buf.includes(Buffer.from(`ppt/slides/slide${i}.xml`))).toBe(true);
    expect(buf.includes(Buffer.from(`ppt/slides/slide${deck.slides.length + 1}.xml`))).toBe(false);
    const { text } = await unzip(buf);
    expect(text).toContain('<p:sldSz cx="9144000" cy="5143500"');
    expect(text).toContain('数据治理评估报告');
    expect(text).toContain('<a:tbl>');
  });

  it('IR → xlsx：可用 exceljs 重新打开，表头与数据一致', async () => {
    const buf = await renderXlsx(workbook);
    expect(buf.subarray(0, 2).toString('latin1')).toBe('PK');
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    // exceljs 自带的 Buffer 类型与 Node 的 Buffer 不兼容，按其声明转为 ArrayBuffer 视图
    await wb.xlsx.load(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as unknown as Parameters<typeof wb.xlsx.load>[0]);
    expect(wb.worksheets).toHaveLength(1);
    const ws = wb.worksheets[0];
    expect(ws.name).toBe('一、现状分析');
    expect(ws.getRow(1).getCell(1).value).toBe('维度');
    expect(ws.getRow(1).getCell(2).value).toBe('现状');
    expect(ws.getRow(2).getCell(1).value).toBe('完整性');
    expect(ws.getRow(2).getCell(2).value).toBe('80%');
    expect(ws.getRow(2).getCell(3).value).toBe('95%');
    expect(ws.views[0].state).toBe('frozen');
    expect(ws.autoFilter).toBe('A1:C1');
  }, 60_000);

  it('IR → xlsx：数字列显式数字格式（整数 0 / 小数 0.##），文本列不设', async () => {
    const buf = await renderXlsx(workbookFromAssessments([{ dimension: '数据治理', score: 3, level: 'L3', evidenceCount: 2 }, { dimension: '数据质量', score: 3.5, level: 'L3', evidenceCount: 1 }]));
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const ws = wb.worksheets[0];
    expect(ws.getRow(2).getCell(2).numFmt).toBe('0.##');
    expect(ws.getRow(2).getCell(6).numFmt).toBe('0');
    expect(ws.getRow(2).getCell(1).numFmt).toBeUndefined();
    // CJK 列宽按全角 2 个字符估算
    expect(ws.getColumn(1).width ?? 0).toBeGreaterThan(ws.getColumn(3).width ?? 0);
  }, 60_000);
});

describe('deckFromReport：指标卡 / 路线图 / 长内容分页', () => {
  const build = (md: string) => deckFromReport(irFromMarkdown('数据治理评估报告', md));

  it('「指标 | 数值」表 → 指标卡页；「维度 | 现状 | 目标」仍是表格页', () => {
    const deck = build(
      ['## 二、关键指标', '', '| 指标 | 数值 |', '| --- | --- |', '| 数据完整性 | 80% |', '| 主数据重复率 | 30% |', '', '## 三、现状', '', '| 维度 | 现状 | 目标 |', '| --- | --- | --- |', '| 完整性 | 80% | 95% |'].join('\n'),
    );
    const metrics = deck.slides.filter((s) => s.type === 'metrics');
    expect(metrics).toHaveLength(1);
    if (metrics[0].type === 'metrics') {
      expect(metrics[0].title).toBe('二、关键指标');
      expect(metrics[0].metrics).toEqual([
        { label: '数据完整性', value: '80%' },
        { label: '主数据重复率', value: '30%' },
      ]);
    }
    const tables = deck.slides.filter((s) => s.type === 'table');
    expect(tables).toHaveLength(1);
    if (tables[0].type === 'table') expect(tables[0].title).toBe('三、现状');
  });

  it('「维度 | 得分 | 说明」三列表 → 带备注的指标卡', () => {
    const deck = build(['## 评估结果', '', '| 维度 | 得分 | 说明 |', '| --- | --- | --- |', '| 数据战略 | 2.8 | 缺乏战略文件 |', '| 数据治理 | 3.1 | 已建立组织 |'].join('\n'));
    const m = deck.slides.find((s) => s.type === 'metrics');
    expect(m?.type === 'metrics' && m.metrics[0]).toEqual({ label: '数据战略', value: '2.8', note: '缺乏战略文件' });
  });

  it('「阶段 | 时间 | 工作事项」表 → 路线图页，事项按分号拆分，其余列并入事项', () => {
    const deck = build(
      ['## 三、实施路线图', '', '| 阶段 | 时间 | 工作事项 | 负责人 |', '| --- | --- | --- | --- |', '| 第一阶段：夯实基础 | 2026 Q1 | 建立组织；盘点资产 | 数据办 |'].join('\n'),
    );
    const r = deck.slides.find((s) => s.type === 'roadmap');
    expect(r?.type === 'roadmap' && r.phases).toEqual([{ name: '第一阶段：夯实基础', period: '2026 Q1', items: ['建立组织', '盘点资产', '负责人：数据办'] }]);
    expect(deck.slides.some((s) => s.type === 'table')).toBe(false);
  });

  it('「第一阶段（1-3 个月）：…」要点 → 路线图页，非阶段要点保留为要点页', () => {
    const deck = build(
      [
        '## 实施计划',
        '',
        '总体分三步推进。',
        '',
        '- 第一阶段（1-3 个月）：夯实基础：建立组织；盘点资产',
        '- 第二阶段（4-6 个月）：完善标准：制定数据标准',
        '- 第三阶段：推广：全面推广',
        '- 预算另行审批',
      ].join('\n'),
    );
    const r = deck.slides.find((s) => s.type === 'roadmap');
    expect(r?.type === 'roadmap' && r.phases).toEqual([
      { name: '第一阶段：夯实基础', period: '1-3 个月', items: ['建立组织', '盘点资产'] },
      { name: '第二阶段：完善标准', period: '4-6 个月', items: ['制定数据标准'] },
      { name: '第三阶段：推广', items: ['全面推广'] },
    ]);
    const bullets = deck.slides.filter((s) => s.type === 'bullets');
    expect(bullets).toHaveLength(1);
    // 要点顺序沿用既有规则：先 bullets 后 paragraphs
    if (bullets[0].type === 'bullets') expect(bullets[0].bullets).toEqual(['预算另行审批', '总体分三步推进。']);
  });

  it('标题含「摘要 / 指标」且过半要点为「标签：取值」→ 指标卡页，其余要点保留', () => {
    const deck = build(['## 评估摘要', '', '- 综合得分：3.2 分', '- 成熟度等级：L3 流程级', '- 建议优先补齐数据标准。'].join('\n'));
    const m = deck.slides.find((s) => s.type === 'metrics');
    expect(m?.type === 'metrics' && m.metrics).toEqual([
      { label: '综合得分', value: '3.2 分' },
      { label: '成熟度等级', value: 'L3 流程级' },
    ]);
    const b = deck.slides.find((s) => s.type === 'bullets');
    expect(b?.type === 'bullets' && b.bullets).toEqual(['建议优先补齐数据标准。']);
  });

  it('要点 / 表格超限时自动分页并编号', () => {
    const bullets = Array.from({ length: 13 }, (_, i) => `- 要点 ${i + 1}`);
    const rows = Array.from({ length: 11 }, (_, i) => `| ${i + 1} | 内容 |`);
    const deck = build(['## 一、要点', '', ...bullets, '', '## 二、清单', '', '| 序号 | 内容 |', '| --- | --- |', ...rows].join('\n'));
    expect(deck.slides.filter((s) => s.type === 'bullets').map((s) => (s.type === 'bullets' ? s.title : ''))).toEqual(['一、要点', '一、要点（2）', '一、要点（3）']);
    const tables = deck.slides.filter((s) => s.type === 'table');
    expect(tables.map((s) => (s.type === 'table' ? s.title : ''))).toEqual(['二、清单', '二、清单（2）']);
    if (tables[0].type === 'table' && tables[1].type === 'table') {
      expect(tables[0].table.rows).toHaveLength(8);
      expect(tables[1].table.rows).toHaveLength(3);
    }
  });

  it('IR → pptx：指标卡与路线图页可渲染，文本框带 isTextBox', async () => {
    const deck = build(['## 关键指标', '', '| 指标 | 数值 |', '| --- | --- |', '| 完整性 | 80% |', '', '## 路线图', '', '- 第一阶段：夯实基础', '- 第二阶段：提升'].join('\n'));
    const buf = await renderPptx(deck);
    const { zip, text } = await unzip(buf);
    expect(text).toContain('txBox="1"');
    expect(text).toContain('完整性');
    expect(text).toContain('第二阶段');
    // ZIP 中不含目录项（云办公服务兼容）
    expect(Object.values(zip.files).filter((f) => f.dir)).toEqual([]);
  });
});

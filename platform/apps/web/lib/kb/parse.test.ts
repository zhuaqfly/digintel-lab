import { describe, expect, it } from 'vitest';
import { extractText } from './parse';

const enc = new TextEncoder();

describe('extractText', () => {
  it('md / txt 直读为 UTF-8 文本', async () => {
    const r = await extractText('说明.md', enc.encode('# 标题\n\n正文内容'));
    expect(r.status).toBe('ok');
    expect(r.text).toContain('正文内容');
    const t = await extractText('notes.txt', enc.encode('纯文本'));
    expect(t.status).toBe('ok');
    expect(t.text).toBe('纯文本');
  });

  it('docx 通过 mammoth 抽取正文', async () => {
    const { Document, Packer, Paragraph } = await import('docx');
    const doc = new Document({ sections: [{ children: [new Paragraph('数据治理第一步是主数据统一')] }] });
    const buf = await Packer.toBuffer(doc);
    const r = await extractText('报告.docx', new Uint8Array(buf));
    expect(r.status).toBe('ok');
    expect(r.text).toContain('主数据统一');
  }, 20000);

  it('xlsx 按工作表抽取行文本，公式取结果、富文本拼接', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('现状评估');
    ws.addRow(['维度', '现状', '目标']);
    ws.addRow(['完整性', 0.8, { formula: 'A2', result: '95%' }]);
    ws.addRow(['及时性', { richText: [{ text: '富文本' }, { text: '拼接' }] }, '实时']);
    ws.addRow(['', null, '   ']);
    wb.addWorksheet('空表');
    const r = await extractText('评估.xlsx', new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(r.status).toBe('ok');
    expect(r.text).toBe('## 现状评估\n维度\t现状\t目标\n完整性\t0.8\t95%\n及时性\t富文本拼接\t实时\n## 空表');
  }, 20000);

  it('pptx 按页码顺序抽取段落文本：实体解码、换行、跳过空段落', async () => {
    const JSZip = (await import('jszip')).default;
    const slide = (body: string) => `<p:sld><p:cSld><p:spTree><p:sp><p:txBody>${body}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
    const zip = new JSZip();
    zip.file('ppt/slides/slide1.xml', slide('<a:p><a:r><a:t>R&amp;D 举措</a:t></a:r></a:p><a:p><a:r><a:t>第一行</a:t></a:r><a:br/><a:r><a:t>第二行</a:t></a:r></a:p>'));
    zip.file('ppt/slides/slide10.xml', slide('<a:p><a:r><a:t>第十页</a:t></a:r></a:p>'));
    zip.file('ppt/slides/slide2.xml', slide('<a:p/><a:p><a:r><a:t></a:t></a:r></a:p><a:p><a:r><a:t>第二页 &lt;要点&gt;</a:t></a:r></a:p>'));
    zip.file('ppt/slides/_rels/slide1.xml.rels', '<Relationships/>');
    const r = await extractText('方案.pptx', new Uint8Array(await zip.generateAsync({ type: 'uint8array' })));
    expect(r.status).toBe('ok');
    expect(r.text).toBe('## 第 1 页\nR&D 举措\n第一行\n第二行\n## 第 2 页\n第二页 <要点>\n## 第 3 页\n第十页');
  }, 20000);

  it('平台生成的 pptx 也能抽回标题与要点', async () => {
    const { deckFromReport } = await import('@digintel/ir');
    const { renderPptx } = await import('@digintel/renderers');
    const { irFromMarkdown } = await import('@/lib/artifacts');
    const ir = irFromMarkdown('数据治理评估报告', '# 一、现状分析\n\n- 数据质量参差不齐\n- 主数据重复率超过 30%。');
    const r = await extractText('交付.pptx', new Uint8Array(await renderPptx(deckFromReport(ir))));
    expect(r.status).toBe('ok');
    expect(r.text).toContain('数据治理评估报告');
    expect(r.text).toContain('主数据重复率超过 30%。');
  }, 20000);

  it('不支持的类型返回 unsupported', async () => {
    const r = await extractText('图片.png', enc.encode('x'));
    expect(r.status).toBe('unsupported');
    expect(r.error).toMatch(/不支持/);
  });

  it('损坏文件返回 failed 并带原因', async () => {
    const r = await extractText('坏文件.docx', enc.encode('not a zip'));
    expect(r.status).toBe('failed');
    expect(r.error).toBeTruthy();
  });
});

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

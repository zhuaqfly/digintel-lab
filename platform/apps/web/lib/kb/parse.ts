// 资料文本抽取：md / txt 直读；docx → mammoth；pdf → unpdf；xlsx → exceljs；pptx → jszip 读幻灯片 XML；其它格式标记为 unsupported
import path from 'node:path';

export type ExtractStatus = 'ok' | 'unsupported' | 'failed';

export interface ExtractResult {
  status: ExtractStatus;
  text: string;
  error?: string;
}

const TEXT_EXT = new Set(['.md', '.txt', '.markdown', '.csv', '.json', '.log']);

export function fileExt(name: string): string {
  return path.extname(name).toLowerCase();
}

export async function extractText(name: string, buf: Uint8Array): Promise<ExtractResult> {
  const ext = fileExt(name);
  try {
    if (TEXT_EXT.has(ext)) {
      return { status: 'ok', text: new TextDecoder('utf-8', { fatal: false }).decode(buf) };
    }
    if (ext === '.docx') {
      const mammoth = (await import('mammoth')).default;
      const r = await mammoth.extractRawText({ buffer: Buffer.from(buf) });
      return { status: 'ok', text: r.value };
    }
    if (ext === '.pdf') {
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(buf);
      const r = await extractText(pdf, { mergePages: true });
      return { status: 'ok', text: r.text };
    }
    if (ext === '.xlsx' || ext === '.xlsm') {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as unknown as ArrayBuffer);
      const parts: string[] = [];
      wb.eachSheet((ws) => {
        parts.push(`## ${ws.name}`);
        ws.eachRow((row) => {
          const cells = (Array.isArray(row.values) ? row.values : []).slice(1).map((v) => {
            if (v === null || v === undefined) return '';
            if (typeof v === 'object') {
              const x = v as { text?: unknown; result?: unknown; richText?: { text: string }[] };
              if (x.result !== undefined) return String(x.result);
              if (Array.isArray(x.richText)) return x.richText.map((t) => t.text).join('');
              if (x.text !== undefined) return String(x.text);
              return '';
            }
            return String(v);
          });
          if (cells.some((c) => c.trim())) parts.push(cells.join('\t'));
        });
      });
      return { status: 'ok', text: parts.join('\n') };
    }
    if (ext === '.pptx') return { status: 'ok', text: await pptxText(buf) };
    return { status: 'unsupported', text: '', error: `不支持的文件类型 ${ext || '(无扩展名)'}，可上传 md / txt / docx / pdf / xlsx / pptx` };
  } catch (e) {
    return { status: 'failed', text: '', error: e instanceof Error ? e.message : String(e) };
  }
}

const XML_ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };

/** 解码 XML 文本节点里的实体 */
function decodeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&(lt|gt|quot|apos);/g, (m) => XML_ENTITIES[m])
    .replace(/&amp;/g, '&');
}

/** pptx：按页抽取段落文本（<a:p> 内 <a:t> 拼接，<a:br/> 视为换行），页标题「## 第 n 页」 */
export async function pptxText(buf: Uint8Array): Promise<string> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(buf);
  const slides = Object.keys(zip.files)
    .map((name) => ({ name, no: Number(/^ppt\/slides\/slide(\d+)\.xml$/.exec(name)?.[1]) }))
    .filter((s) => Number.isFinite(s.no))
    .sort((a, b) => a.no - b.no);
  const parts: string[] = [];
  for (const [i, slide] of slides.entries()) {
    const xml = await zip.files[slide.name].async('string');
    const paras = [...xml.matchAll(/<a:p\b[^>]*(?<!\/)>([\s\S]*?)<\/a:p>/g)].map((p) =>
      [...p[1].matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>|<a:br\s*\/>/g)].map((m) => (m[1] === undefined ? '\n' : decodeXml(m[1]))).join(''),
    );
    const text = paras.filter((t) => t.trim());
    if (text.length) parts.push(`## 第 ${i + 1} 页`, ...text);
  }
  return parts.join('\n');
}

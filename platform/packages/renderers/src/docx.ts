// DeliverableIR → Word（docx）
// 工程约定参考 anthropics-skills/docx：表格同时设 columnWidths 与每格 width（DXA，列宽之和 = 表宽）、
// 底纹用 ShadingType.CLEAR、每个标题级别在 styles.default 中定义字体 / 段前段后 / keepNext、分页符必须包在 Paragraph 内
import {
  AlignmentType,
  Document,
  HeadingLevel,
  LevelFormat,
  PageBreak,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
  type IRunOptions,
} from 'docx';
import { sourceLabel, type DeliverableIR, type IRSection, type IRTable } from '@digintel/ir';

const FONT = { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: '微软雅黑', cs: 'Calibri' };
const ACCENT = '1F4E79';
/** A4 宽 11906 DXA，左右边距各 1440 → 正文宽度 */
const PAGE_MARGIN = 1440;
const CONTENT_WIDTH = 11906 - 2 * PAGE_MARGIN;

function run(text: string, opts: IRunOptions = {}): TextRun {
  return new TextRun({ text, font: FONT, ...opts });
}

/** 列宽按各列最长内容加权（4–40），取整后补齐到表宽 */
function columnWidths(t: IRTable): number[] {
  const weights = t.headers.map((_, c) => Math.min(40, Math.max(4, Math.max(t.headers[c].length, ...t.rows.map((r) => (r[c] ?? '').length)))));
  const sum = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => Math.floor((w / sum) * CONTENT_WIDTH));
  widths[widths.length - 1] += CONTENT_WIDTH - widths.reduce((a, b) => a + b, 0);
  return widths;
}

function tableToDocx(t: IRTable): Table {
  const widths = columnWidths(t);
  const cell = (text: string, header: boolean, c: number) =>
    new TableCell({
      width: { size: widths[c], type: WidthType.DXA },
      shading: header ? { type: ShadingType.CLEAR, color: 'auto', fill: 'E8EEF7' } : undefined,
      verticalAlign: VerticalAlign.CENTER,
      margins: { top: 80, bottom: 80, left: 120, right: 120 },
      children: [new Paragraph({ children: [run(text, { bold: header, size: 20 })] })],
    });
  const rows = [
    new TableRow({ tableHeader: true, children: t.headers.map((h, c) => cell(h, true, c)) }),
    ...t.rows.map((r) => new TableRow({ children: t.headers.map((_, i) => cell(r[i] ?? '', false, i)) })),
  ];
  return new Table({ width: { size: CONTENT_WIDTH, type: WidthType.DXA }, columnWidths: widths, rows });
}

/** 标题样式由 styles.default 的 heading1–4 统一定义，这里只指定级别 */
function sectionToDocx(s: IRSection, depth: number): (Paragraph | Table)[] {
  const heading = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4][Math.min(depth - 1, 3)];
  const out: (Paragraph | Table)[] = [new Paragraph({ heading, children: [run(s.heading)] })];
  for (const p of s.paragraphs) out.push(new Paragraph({ spacing: { after: 120 }, children: [run(p)] }));
  for (const b of s.bullets) out.push(new Paragraph({ numbering: { reference: 'bullets', level: 0 }, children: [run(b)] }));
  for (const t of s.tables) out.push(tableToDocx(t), new Paragraph({ spacing: { after: 120 } }));
  for (const sub of s.sections) out.push(...sectionToDocx(sub, depth + 1));
  return out;
}

export async function renderDocx(ir: DeliverableIR, options: { creator?: string } = {}): Promise<Buffer> {
  const m = ir.meta ?? {};
  const metaLine = [m.client, m.project, m.stage, m.author, m.date].filter(Boolean).join(' · ');

  const doc = new Document({
    creator: options.creator ?? '数智化咨询智能体平台',
    title: ir.title,
    styles: {
      default: {
        document: { run: { font: FONT, size: 22 } },
        // 每级标题各自定义字体 / 字号 / 段前段后 / keepNext（内置样式不会继承这些）
        heading1: { run: { font: FONT, size: 32, bold: true, color: ACCENT }, paragraph: { spacing: { before: 360, after: 160 }, keepNext: true } },
        heading2: { run: { font: FONT, size: 28, bold: true, color: ACCENT }, paragraph: { spacing: { before: 280, after: 120 }, keepNext: true } },
        heading3: { run: { font: FONT, size: 24, bold: true, color: '1F2937' }, paragraph: { spacing: { before: 240, after: 100 }, keepNext: true } },
        heading4: { run: { font: FONT, size: 22, bold: true, color: '1F2937' }, paragraph: { spacing: { before: 200, after: 80 }, keepNext: true } },
      },
      paragraphStyles: [
        { id: 'DocSubtitle', name: 'Doc Subtitle', basedOn: 'Normal', run: { color: '555555', size: 24 }, paragraph: { alignment: AlignmentType.CENTER } },
      ],
    },
    numbering: {
      config: [
        {
          reference: 'bullets',
          levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }],
        },
      ],
    },
    sections: [
      {
        properties: { page: { margin: { top: PAGE_MARGIN, right: PAGE_MARGIN, bottom: PAGE_MARGIN, left: PAGE_MARGIN } } },
        children: [
          // 封面：标题块垂直居中偏上，之后分页
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 4800, after: 120 }, children: [run(ir.title, { bold: true, size: 44, color: ACCENT })] }),
          ...(ir.subtitle ? [new Paragraph({ style: 'DocSubtitle', children: [run(ir.subtitle)] })] : []),
          ...(metaLine ? [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 360 }, children: [run(metaLine, { color: '777777', size: 20 })] })] : []),
          new Paragraph({ children: [new PageBreak()] }),
          ...ir.sections.flatMap((s) => sectionToDocx(s, 1)),
          ...(ir.sources.length
            ? [
                new Paragraph({ heading: HeadingLevel.HEADING_2, children: [run('参考资料')] }),
                ...ir.sources.map((s) => new Paragraph({ numbering: { reference: 'bullets', level: 0 }, children: [run(sourceLabel(s), { size: 20 })] })),
              ]
            : []),
        ],
      },
    ],
  });
  return Packer.toBuffer(doc);
}

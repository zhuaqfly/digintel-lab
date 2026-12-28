// DeckIR → PowerPoint（pptx，16:9），无模板文件，样式内置
// 工程约定参考 anthropics-skills/pptx：颜色不带 #、文本框统一 isTextBox + margin 0、标题下不加装饰色条、不留侧边装饰条、
// 字号保持标题 / 正文对比且不低于 10pt、长内容由 IR 层分页而不是靠缩小字号
import * as pptxgenjs from 'pptxgenjs';
import type { DeckIR, DeckSlide } from '@digintel/ir';

const ACCENT = '1F4E79';
const ACCENT_SOFT = 'E8EEF7';
const ACCENT_LIGHT = '3B6FA0';
const TEXT = '1F2937';
const MUTED = '6B7280';
const LINE = 'D9DEE7';
const WHITE = 'FFFFFF';
const SUBTLE = 'DBE7F5';
const FONT = '微软雅黑';

/** 字级：标题 28 / 正文 14 / 说明与表格 10–12，均不低于 10pt */
const SIZE = { title: 28, body: 14, agenda: 16, metric: 28, caption: 10, tableHeader: 11, table: 10 };

/** 16:9 = 10in × 5.625in */
const W = 10;
const H = 5.625;
const MARGIN = 0.5;
const CONTENT_TOP = 1.15;

// pptxgenjs 的类型声明为 ESM 语法但包本身是 CJS：NodeNext 下 default 被建模为整个模块命名空间，bundler 下为类。
// 运行时（vite / webpack / Node 外置依赖）的 default 均为类本身，这里仅在类型层兼容两种建模。
type RawDefault = (typeof pptxgenjs)['default'];
type PresClass = RawDefault extends abstract new (...args: never[]) => unknown
  ? RawDefault
  : RawDefault extends { default: infer C }
    ? C extends abstract new (...args: never[]) => unknown
      ? C
      : never
    : never;
type Pres = InstanceType<PresClass>;
type Slide = ReturnType<Pres['addSlide']>;
type TextOpts = NonNullable<Parameters<Slide['addText']>[1]>;
const PptxGenJS = pptxgenjs.default as unknown as new () => Pres;

/** 无 placeholder 的 addText 须 isTextBox:true（否则读屏软件将其读作图形）；统一 margin 0 使文字与形状边缘对齐 */
const tb = (o: TextOpts): TextOpts => ({ isTextBox: true, margin: 0, ...o });
const box = (x: number, y: number, w: number, h: number): TextOpts => ({ x, y, w, h, fontFace: FONT });

function addFooter(slide: Slide, deck: DeckIR, page: number) {
  slide.addText(deck.title, tb({ ...box(MARGIN, H - 0.45, 7, 0.3), fontSize: SIZE.caption, color: MUTED }));
  slide.addText(String(page), tb({ ...box(W - MARGIN - 0.5, H - 0.45, 0.5, 0.3), fontSize: SIZE.caption, color: MUTED, align: 'right' }));
}

/** 内容页统一版式：标题（各页固定位置）+ 页脚；标题下不加装饰线 */
function addTitle(slide: Slide, deck: DeckIR, title: string, page: number) {
  slide.addText(title, tb({ ...box(MARGIN, 0.3, W - 2 * MARGIN, 0.65), fontSize: SIZE.title, bold: true, color: ACCENT, valign: 'middle' }));
  addFooter(slide, deck, page);
}

function addCover(slide: Slide, s: Extract<DeckSlide, { type: 'cover' | 'closing' }>) {
  slide.addShape('rect', { x: 0, y: 0, w: W, h: H, fill: { color: ACCENT }, line: { color: ACCENT } });
  slide.addText(s.title, tb({ ...box(1, 1.7, W - 2, 1.1), fontSize: 36, bold: true, color: WHITE, align: 'center', valign: 'middle' }));
  if ('subtitle' in s && s.subtitle) slide.addText(s.subtitle, tb({ ...box(1, 2.8, W - 2, 0.6), fontSize: 18, color: SUBTLE, align: 'center' }));
  if ('meta' in s && s.meta) slide.addText(s.meta, tb({ ...box(1, 3.5, W - 2, 0.5), fontSize: 12, color: 'B9CDE6', align: 'center' }));
  if ('lines' in s) {
    s.lines.forEach((line, i) => slide.addText(line, tb({ ...box(1, 2.9 + i * 0.45, W - 2, 0.4), fontSize: i === 0 ? 16 : 12, color: i === 0 ? WHITE : SUBTLE, align: 'center' })));
  }
}

function addAgenda(slide: Slide, deck: DeckIR, s: Extract<DeckSlide, { type: 'agenda' }>, page: number) {
  addTitle(slide, deck, s.title, page);
  // 超过 7 项时改为两栏，避免纵向溢出
  const cols = s.items.length > 7 ? 2 : 1;
  const perCol = Math.ceil(s.items.length / cols);
  const colW = (W - 2 * MARGIN - (cols - 1) * 0.4) / cols;
  const step = Math.min(0.5, (H - CONTENT_TOP - 0.6) / perCol);
  s.items.forEach((item, i) => {
    const col = Math.floor(i / perCol);
    const row = i % perCol;
    const x = MARGIN + col * (colW + 0.4);
    const y = CONTENT_TOP + row * step;
    slide.addText(String(i + 1).padStart(2, '0'), tb({ ...box(x, y, 0.6, step), fontSize: SIZE.agenda, bold: true, color: '9DB6D3', valign: 'middle' }));
    slide.addText(item, tb({ ...box(x + 0.7, y, colW - 0.7, step), fontSize: SIZE.agenda, color: TEXT, valign: 'middle' }));
  });
}

function addBullets(slide: Slide, deck: DeckIR, s: Extract<DeckSlide, { type: 'bullets' }>, page: number) {
  addTitle(slide, deck, s.title, page);
  const body = s.bullets.map((b, i) => ({ text: b, options: { bullet: { indent: 15 }, breakLine: i < s.bullets.length - 1, paraSpaceAfter: 6 } }));
  slide.addText(body, tb({ ...box(MARGIN, CONTENT_TOP, W - 2 * MARGIN, H - CONTENT_TOP - 0.7 - (s.note ? 0.5 : 0)), fontSize: SIZE.body, color: TEXT, valign: 'top' }));
  if (s.note) slide.addText(s.note, tb({ ...box(MARGIN, H - 1.2, W - 2 * MARGIN, 0.4), fontSize: SIZE.caption + 1, italic: true, color: MUTED }));
}

function addMetrics(slide: Slide, deck: DeckIR, s: Extract<DeckSlide, { type: 'metrics' }>, page: number) {
  addTitle(slide, deck, s.title, page);
  const perRow = Math.min(Math.max(1, s.metrics.length), 4);
  const gap = 0.2;
  const cardW = (W - 2 * MARGIN - gap * (perRow - 1)) / perRow;
  // 取值越长字号越小（28 → 18），保证卡片内不换行溢出
  const longest = Math.max(...s.metrics.map((m) => m.value.length));
  const valueSize = longest <= 6 ? SIZE.metric : longest <= 10 ? 22 : 18;
  s.metrics.forEach((m, i) => {
    const row = Math.floor(i / 4);
    const col = i % 4;
    const x = MARGIN + col * (cardW + gap);
    const y = CONTENT_TOP + 0.3 + row * 1.9;
    slide.addShape('roundRect', { x, y, w: cardW, h: 1.6, fill: { color: ACCENT_SOFT }, line: { color: LINE }, rectRadius: 0.08 });
    slide.addText(m.label, tb({ ...box(x + 0.15, y + 0.15, cardW - 0.3, 0.4), fontSize: 12, color: MUTED, bold: true }));
    slide.addText(m.value, tb({ ...box(x + 0.15, y + 0.55, cardW - 0.3, 0.6), fontSize: valueSize, bold: true, color: ACCENT }));
    if (m.note) slide.addText(m.note, tb({ ...box(x + 0.15, y + 1.15, cardW - 0.3, 0.35), fontSize: SIZE.caption, color: MUTED }));
  });
}

function addTableSlide(slide: Slide, deck: DeckIR, s: Extract<DeckSlide, { type: 'table' }>, page: number) {
  addTitle(slide, deck, s.title, page);
  const { headers, rows } = s.table;
  const cell = (text: string, header = false, idx = 0) => ({
    text,
    options: header
      ? { bold: true, color: WHITE, fill: { color: ACCENT }, fontSize: SIZE.tableHeader, align: 'left' as const, valign: 'middle' as const }
      : { color: TEXT, fill: { color: idx % 2 ? WHITE : 'F3F6FA' }, fontSize: SIZE.table, valign: 'top' as const },
  });
  const tableRows = [headers.map((h) => cell(h, true)), ...rows.map((r, i) => headers.map((_, c) => cell(r[c] ?? '', false, i)))];
  slide.addTable(tableRows, {
    x: MARGIN,
    y: CONTENT_TOP,
    w: W - 2 * MARGIN,
    colW: (W - 2 * MARGIN) / headers.length,
    border: { type: 'solid', color: LINE, pt: 0.5 },
    fontFace: FONT,
    margin: 0.06,
    autoPage: false,
  });
}

function addRoadmap(slide: Slide, deck: DeckIR, s: Extract<DeckSlide, { type: 'roadmap' }>, page: number) {
  addTitle(slide, deck, s.title, page);
  const n = Math.max(1, s.phases.length);
  const gap = 0.1;
  const w = (W - 2 * MARGIN - gap * (n - 1)) / n;
  const itemsTop = CONTENT_TOP + 1.15;
  s.phases.forEach((p, i) => {
    const x = MARGIN + i * (w + gap);
    const color = i === 0 ? ACCENT : ACCENT_LIGHT;
    slide.addShape('roundRect', { x, y: CONTENT_TOP + 0.2, w, h: 0.55, fill: { color }, line: { color }, rectRadius: 0.05 });
    slide.addText(p.name, tb({ ...box(x, CONTENT_TOP + 0.2, w, 0.55), fontSize: 13, bold: true, color: WHITE, align: 'center', valign: 'middle' }));
    if (p.period) slide.addText(p.period, tb({ ...box(x, CONTENT_TOP + 0.8, w, 0.3), fontSize: SIZE.caption, color: MUTED, align: 'center' }));
    const body = p.items.map((it, k) => ({ text: it, options: { bullet: { indent: 10 }, breakLine: k < p.items.length - 1, paraSpaceAfter: 4 } }));
    if (body.length) slide.addText(body, tb({ ...box(x + 0.05, itemsTop, w - 0.1, H - itemsTop - 0.65), fontSize: SIZE.table, color: TEXT, valign: 'top' }));
  });
}

export async function renderPptx(deck: DeckIR, options: { creator?: string } = {}): Promise<Buffer> {
  const pres = new PptxGenJS();
  pres.layout = 'LAYOUT_16x9';
  pres.title = deck.title;
  pres.author = options.creator ?? '数智化咨询智能体平台';
  pres.company = '数智化咨询智能体平台';
  pres.theme = { headFontFace: FONT, bodyFontFace: FONT };

  deck.slides.forEach((s, idx) => {
    const slide = pres.addSlide();
    slide.background = { color: WHITE };
    const page = idx + 1;
    switch (s.type) {
      case 'cover':
      case 'closing':
        addCover(slide, s);
        break;
      case 'agenda':
        addAgenda(slide, deck, s, page);
        break;
      case 'bullets':
        addBullets(slide, deck, s, page);
        break;
      case 'metrics':
        addMetrics(slide, deck, s, page);
        break;
      case 'table':
        addTableSlide(slide, deck, s, page);
        break;
      case 'roadmap':
        addRoadmap(slide, deck, s, page);
        break;
    }
  });

  const out = await pres.write({ outputType: 'nodebuffer' });
  const buf = toBuffer(out);
  // pptxgenjs 会在 ZIP 中写入目录项，部分云办公服务（SharePoint / Teams 协同）会因此拒绝打开；
  // 注意不能用 zip.remove('dir/')（它会递归删除目录下全部文件），这里只把文件项重新打包
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(buf);
  const entries = Object.entries(zip.files);
  if (!entries.some(([, e]) => e.dir)) return buf;
  const clean = new JSZip();
  for (const [path, entry] of entries) {
    // createFolders 默认为 true，会重新生成目录项，须关闭
    if (!entry.dir) clean.file(path, await entry.async('nodebuffer'), { binary: true, createFolders: false });
  }
  return clean.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function toBuffer(out: Awaited<ReturnType<Pres['write']>>): Buffer {
  if (out instanceof Uint8Array) return Buffer.from(out.buffer, out.byteOffset, out.byteLength);
  if (out instanceof ArrayBuffer) return Buffer.from(out);
  throw new Error('pptxgenjs 返回了意外的输出类型');
}

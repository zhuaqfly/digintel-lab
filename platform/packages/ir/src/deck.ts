// DeckIR（幻灯片）与 WorkbookIR（表格）：与渲染器无关的结构化模型 + 从 DeliverableIR 派生
import { z } from 'zod';
import type { DeliverableIR } from './index.js';
import { IRTableSchema, type IRTable } from './table.js';

export const DeckSlideSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('cover'), title: z.string().min(1), subtitle: z.string().optional(), meta: z.string().optional() }),
  z.object({ type: z.literal('agenda'), title: z.string().min(1), items: z.array(z.string()).default([]) }),
  z.object({ type: z.literal('bullets'), title: z.string().min(1), bullets: z.array(z.string()).default([]), note: z.string().optional() }),
  z.object({
    type: z.literal('metrics'),
    title: z.string().min(1),
    metrics: z.array(z.object({ label: z.string().min(1), value: z.string().min(1), note: z.string().optional() })).default([]),
  }),
  z.object({ type: z.literal('table'), title: z.string().min(1), table: IRTableSchema }),
  z.object({
    type: z.literal('roadmap'),
    title: z.string().min(1),
    phases: z.array(z.object({ name: z.string().min(1), period: z.string().optional(), items: z.array(z.string()).default([]) })).default([]),
  }),
  z.object({ type: z.literal('closing'), title: z.string().min(1), lines: z.array(z.string()).default([]) }),
]);

export const DeckIRSchema = z.object({
  title: z.string().min(1),
  subtitle: z.string().optional(),
  slides: z.array(DeckSlideSchema).min(1),
});

export type DeckIR = z.infer<typeof DeckIRSchema>;
export type DeckSlide = DeckIR['slides'][number];

const MAX_SLIDES = 30;
const BULLET_MAX_CHARS = 160;
/** 单页要点上限（条数 / 总字数任一超限即分页）、单页表格预算（行数 / 单元格总字数）与指标卡上限，避免正文溢出 */
const MAX_BULLETS_PER_SLIDE = 6;
const MAX_BULLET_CHARS_PER_SLIDE = 420;
const MAX_TABLE_ROWS_PER_SLIDE = 8;
const MAX_TABLE_CHARS_PER_SLIDE = 500;
const MAX_METRICS = 8;
const MAX_PHASES = 6;

const clip = (s: string, max = BULLET_MAX_CHARS) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

type Metric = { label: string; value: string; note?: string };
type Phase = { name: string; period?: string; items: string[] };

const METRIC_LABEL_HEAD = /(指标|维度|领域|域|名称|项目|关键|KPI|评分项|能力)/i;
const METRIC_VALUE_HEAD = /(数值|指标值|得分|分数|评分|结果|水平|等级|现状|目标|当前|占比|数量)/;
const METRIC_NOTE_HEAD = /(说明|备注|解读|描述|分析)/;
const METRIC_HEADING = /(指标|评分|得分|总览|摘要|概览|关键数据|核心数据|评估结果|看板)/;
/** 「标签：取值」形式，取值足够短才适合做指标卡 */
const KVP_ITEM = /^([^：:]{1,12})[：:]\s*(\S.{0,15})$/;

const PHASE_HEAD = /^(阶段|实施阶段|阶段名称|里程碑|期次|步骤)$/;
const PERIOD_HEAD = /(时间|周期|期间|起止|年份|季度|月份|timeline|date)/i;
const ITEM_HEAD = /(事项|工作|任务|内容|行动|举措|交付|活动|重点|说明|描述)/;
const ROADMAP_HEADING = /(路线图|路线|路径|规划|计划|步骤|分阶段|分期|roadmap|timeline)/i;
const PHASE_PREFIX =
  /^(第[一二三四五六七八九十\d]+(?:阶段|期|步)|阶段\s*[一二三四五六七八九十\d]+|[一二三四五六七八九十\d]+期|短期|中期|长期|近期|远期|Phase\s*\d+)/i;
const CN_ORDINAL = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

const splitItems = (cell: string | undefined) =>
  (cell ?? '')
    .split(/[；;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => clip(s, 80));

const isValueHead = (h: string) => h === '值' || METRIC_VALUE_HEAD.test(h);

/** 「指标 | 数值」两列或「指标 | 数值 | 说明」三列且取值足够短 → 指标卡；否则按普通表格处理 */
function metricsFromTable(t: IRTable): Metric[] | null {
  const [h0, h1, h2] = t.headers;
  const withNote = t.headers.length === 3 && METRIC_NOTE_HEAD.test(h2);
  if (!(METRIC_LABEL_HEAD.test(h0) && isValueHead(h1) && (t.headers.length === 2 || withNote))) return null;
  const metrics: Metric[] = [];
  for (const r of t.rows) {
    if (!r[0] || !r[1]) continue;
    const m: Metric = { label: r[0].trim(), value: r[1].trim() };
    if (withNote && r[2]) m.note = clip(r[2], 40);
    metrics.push(m);
  }
  if (!metrics.length || metrics.length > MAX_METRICS) return null;
  return metrics.every((m) => m.value.length <= 12 && m.label.length <= 16) ? metrics : null;
}

/** 「阶段 | 时间 | 工作事项」类表格 → 路线图；无阶段列时须标题含路线图语义且同时具备时间与事项列，阶段名按序号生成 */
function roadmapFromTable(heading: string, t: IRTable): Phase[] | null {
  const pi = t.headers.findIndex((h) => PHASE_HEAD.test(h.trim()));
  const ti = t.headers.findIndex((h) => PERIOD_HEAD.test(h));
  const ii = t.headers.findIndex((h) => ITEM_HEAD.test(h));
  const ok = pi >= 0 ? ti >= 0 || ii >= 0 : ROADMAP_HEADING.test(heading) && ti >= 0 && ii >= 0;
  if (!ok || t.headers.length > 4 || !t.rows.length || t.rows.length > MAX_PHASES) return null;
  const extra = t.headers.map((_, c) => c).filter((c) => c !== pi && c !== ti && c !== ii);
  return t.rows.map((r, i) => {
    const p: Phase = { name: (r[pi] ?? '').trim() || `第${CN_ORDINAL[i] ?? i + 1}阶段`, items: splitItems(r[ii]) };
    if (ti >= 0 && r[ti]) p.period = r[ti].trim();
    for (const c of extra) if (r[c]) p.items.push(`${t.headers[c]}：${r[c]}`);
    return p;
  });
}

/** 「第一阶段（1-3 个月）：夯实基础：建立组织；盘点资产」→ 阶段名 / 周期 / 事项 */
function phaseFromBullet(b: string): Phase | null {
  const m = b.match(PHASE_PREFIX);
  if (!m) return null;
  let rest = b.slice(m[0].length).replace(/^[\s：:—-]+/, '');
  const p: Phase = { name: m[1].replace(/\s+/g, ' '), items: [] };
  const pm = rest.match(/^[（(]([^）)]{1,30})[）)]/);
  if (pm) {
    p.period = pm[1].trim();
    rest = rest.slice(pm[0].length).replace(/^[\s：:—-]+/, '');
  }
  const ci = rest.search(/[：:]/);
  const head = (ci >= 0 ? rest.slice(0, ci) : rest).trim();
  const body = ci >= 0 ? rest.slice(ci + 1) : '';
  if (head && head.length <= 10 && !/[、，,；;]/.test(head)) p.name = `${p.name}：${head}`;
  else if (head) p.items.push(head);
  p.items.push(...splitItems(body));
  return p;
}

/** 标题含路线图语义且 ≥ 2 条「第 N 阶段…」要点 → 路线图；非阶段要点保留 */
function roadmapFromBullets(heading: string, items: string[]): { phases: Phase[]; rest: string[] } | null {
  if (!ROADMAP_HEADING.test(heading)) return null;
  const phases: Phase[] = [];
  const rest: string[] = [];
  for (const it of items) {
    const p = phaseFromBullet(it);
    if (p && phases.length < MAX_PHASES) phases.push(p);
    else rest.push(it);
  }
  return phases.length >= 2 ? { phases, rest } : null;
}

/** 「标签：取值」要点（≥ 2 条且过半）→ 指标卡；其余要点保留 */
function metricsFromBullets(heading: string, items: string[]): { metrics: Metric[]; rest: string[] } | null {
  if (!METRIC_HEADING.test(heading)) return null;
  const kvp = items.map((it) => it.match(KVP_ITEM)).filter((m): m is RegExpMatchArray => Boolean(m));
  if (kvp.length < 2 || kvp.length * 2 < items.length) return null;
  const used = new Set(kvp.map((m) => m[0]));
  return { metrics: kvp.map((m) => ({ label: m[1].trim(), value: m[2].trim() })), rest: items.filter((it) => !used.has(it)) };
}

/** 要点分页：单页不超过 MAX_BULLETS_PER_SLIDE 条且不超过 MAX_BULLET_CHARS_PER_SLIDE 字 */
function chunkBullets(items: string[]): string[][] {
  const chunks: string[][] = [];
  for (const it of items) {
    const cur = chunks.at(-1);
    const chars = cur?.reduce((n, x) => n + x.length, 0) ?? 0;
    if (!cur || cur.length >= MAX_BULLETS_PER_SLIDE || chars + it.length > MAX_BULLET_CHARS_PER_SLIDE) chunks.push([it]);
    else cur.push(it);
  }
  return chunks;
}

/** 表格分页：单页不超过 MAX_TABLE_ROWS_PER_SLIDE 行且单元格总字数不超过 MAX_TABLE_CHARS_PER_SLIDE */
function chunkTable(t: IRTable): IRTable[] {
  const chunks: IRTable[] = [];
  let rows: string[][] = [];
  let chars = 0;
  const flush = () => {
    if (rows.length) chunks.push({ headers: t.headers, rows });
    rows = [];
    chars = 0;
  };
  for (const r of t.rows) {
    const size = r.reduce((n, c) => n + c.length, 0);
    if (rows.length && (rows.length >= MAX_TABLE_ROWS_PER_SLIDE || chars + size > MAX_TABLE_CHARS_PER_SLIDE)) flush();
    rows.push(r);
    chars += size;
  }
  if (rows.length || !chunks.length) flush();
  return chunks;
}

const slideTitle = (title: string, i: number) => (i ? `${title}（${i + 1}）` : title);

/** 深度优先展开章节 */
export function flattenSections(ir: DeliverableIR): { heading: string; depth: number; paragraphs: string[]; bullets: string[]; tables: IRTable[] }[] {
  const out: { heading: string; depth: number; paragraphs: string[]; bullets: string[]; tables: IRTable[] }[] = [];
  const walk = (s: DeliverableIR['sections'][number], depth: number) => {
    out.push({ heading: s.heading, depth, paragraphs: s.paragraphs, bullets: s.bullets, tables: s.tables });
    for (const sub of s.sections) walk(sub, depth + 1);
  };
  for (const s of ir.sections) walk(s, 1);
  return out;
}

/** 报告 IR → 演示文稿：封面 → 目录 → 各章节要点 / 指标卡 / 路线图 / 表格页（长内容自动分页）→ 结束页 */
export function deckFromReport(ir: DeliverableIR): DeckIR {
  const m = ir.meta ?? {};
  const metaLine = [m.client, m.project, m.stage, m.author, m.date].filter(Boolean).join(' · ');
  const slides: DeckSlide[] = [
    { type: 'cover', title: ir.title, subtitle: ir.subtitle, meta: metaLine || undefined },
    { type: 'agenda', title: '目录', items: ir.sections.map((s) => s.heading) },
  ];
  const full = () => slides.length >= MAX_SLIDES - 1;
  for (const s of flattenSections(ir)) {
    if (full()) break;
    const title = s.depth > 1 ? clip(s.heading, 60) : s.heading;
    // 要点：阶段要点 → 路线图页；「标签：取值」要点 → 指标卡页；其余 → 要点页
    let items = [...s.bullets, ...s.paragraphs.map((p) => clip(p.replace(/\s+/g, ' ')))];
    const roadmap = roadmapFromBullets(s.heading, items);
    if (roadmap) {
      slides.push({ type: 'roadmap', title, phases: roadmap.phases });
      items = roadmap.rest;
    }
    const metrics = metricsFromBullets(s.heading, items);
    if (metrics) {
      slides.push({ type: 'metrics', title, metrics: metrics.metrics });
      items = metrics.rest;
    }
    for (const [i, bullets] of chunkBullets(items).entries()) {
      if (full()) break;
      slides.push({ type: 'bullets', title: slideTitle(title, i), bullets });
    }
    // 表格：阶段表 → 路线图页；指标表 → 指标卡页；其余 → 表格页
    for (const t of s.tables) {
      if (full()) break;
      const phases = roadmapFromTable(s.heading, t);
      if (phases) {
        slides.push({ type: 'roadmap', title, phases });
        continue;
      }
      const cards = metricsFromTable(t);
      if (cards) {
        slides.push({ type: 'metrics', title, metrics: cards });
        continue;
      }
      for (const [i, part] of chunkTable(t).entries()) {
        if (full()) break;
        slides.push({ type: 'table', title: slideTitle(title, i), table: part });
      }
    }
  }
  slides.push({ type: 'closing', title: '谢谢', lines: [ir.title, metaLine].filter((x): x is string => Boolean(x)) });
  return DeckIRSchema.parse({ title: ir.title, subtitle: ir.subtitle, slides });
}

export const WorkbookSheetSchema = z.object({
  /** 工作表名（Excel 限制 31 字符，不含 []:*?/\ ） */
  name: z.string().min(1),
  columns: z.array(z.string()).min(1),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))).default([]),
});

export const WorkbookIRSchema = z.object({ sheets: z.array(WorkbookSheetSchema).min(1) });

export type WorkbookIR = z.infer<typeof WorkbookIRSchema>;
export type WorkbookSheet = WorkbookIR['sheets'][number];
export type CellValue = string | number | null;

/** Excel 工作表名合规化：去非法字符、截断到 31 字符，并用序号保证唯一 */
export function sheetName(raw: string, used: Set<string>): string {
  let name = raw.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Sheet';
  let i = 2;
  const base = name;
  while (used.has(name.toLowerCase())) {
    const suffix = ` (${i++})`;
    name = `${base.slice(0, 31 - suffix.length)}${suffix}`;
  }
  used.add(name.toLowerCase());
  return name;
}

/** 报告 IR 中的全部表格 → 每个表格一个工作表 */
export function workbookFromIR(ir: DeliverableIR): WorkbookIR {
  const used = new Set<string>();
  const sheets: WorkbookSheet[] = [];
  for (const s of flattenSections(ir)) {
    s.tables.forEach((t, i) => {
      const name = sheetName(s.tables.length > 1 ? `${s.heading} ${i + 1}` : s.heading, used);
      const width = t.headers.length;
      sheets.push({ name, columns: t.headers, rows: t.rows.map((r) => Array.from({ length: width }, (_, c) => r[c] ?? '')) });
    });
  }
  if (!sheets.length) {
    // 无表格：输出章节要点表，保证导出不为空
    sheets.push({ name: sheetName('要点', used), columns: ['章节', '要点'], rows: flattenSections(ir).flatMap((s) => [...s.paragraphs, ...s.bullets].map((b) => [s.heading, b])) });
  }
  return WorkbookIRSchema.parse({ sheets });
}

export interface AssessmentRowInput {
  dimension: string;
  score: number;
  level: string;
  note?: string | null;
  status?: string;
  evidenceCount?: number;
}

/** 评估结论 → 评分表 */
export function workbookFromAssessments(list: AssessmentRowInput[]): WorkbookIR {
  return WorkbookIRSchema.parse({
    sheets: [
      {
        name: '评估结论',
        columns: ['维度', '分数', '等级', '状态', '说明', '证据数'],
        rows: list.map((a) => [a.dimension, a.score, a.level, a.status ?? '', a.note ?? '', a.evidenceCount ?? 0]),
      },
    ],
  });
}

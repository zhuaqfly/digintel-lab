// DeliverableIR：交付物中间表示（与渲染器无关的结构化文档模型）
import { z } from 'zod';
import { IRTableSchema, type IRTable } from './table.js';

export { IRTableSchema } from './table.js';
export type { IRTable } from './table.js';
export { DeckIRSchema, DeckSlideSchema, WorkbookIRSchema, WorkbookSheetSchema, deckFromReport, flattenSections, sheetName, workbookFromAssessments, workbookFromIR } from './deck.js';
export type { DeckIR, DeckSlide, WorkbookIR, WorkbookSheet, CellValue, AssessmentRowInput } from './deck.js';

export interface IRSection {
  heading: string;
  paragraphs: string[];
  bullets: string[];
  tables: IRTable[];
  sections: IRSection[];
}

/** 解析前的输入形态：带默认值的字段可省略 */
export interface IRSectionInput {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  tables?: IRTable[];
  sections?: IRSectionInput[];
}

export const IRSectionSchema: z.ZodType<IRSection, z.ZodTypeDef, IRSectionInput> = z.object({
  heading: z.string().min(1),
  paragraphs: z.array(z.string()).default([]),
  bullets: z.array(z.string()).default([]),
  tables: z.array(IRTableSchema).default([]),
  sections: z.lazy(() => z.array(IRSectionSchema)).default([]),
});

export const IRMetaSchema = z.object({
  client: z.string().optional(),
  project: z.string().optional(),
  date: z.string().optional(),
  author: z.string().optional(),
  stage: z.string().optional(),
});

/** 结构化来源：字符串（自由文本）或 {kind, ref, label}（消息 / 资料 / 评估 / 知识） */
export const IRSourceSchema = z.union([
  z.string().min(1),
  z.object({
    kind: z.enum(['message', 'document', 'assessment', 'knowledge']),
    ref: z.string(),
    label: z.string().min(1),
  }),
]);

export type IRSource = z.infer<typeof IRSourceSchema>;

/** 来源的可读标签（渲染器统一使用） */
export function sourceLabel(s: IRSource): string {
  return typeof s === 'string' ? s : `${s.label}（${s.ref}）`;
}

export const DeliverableIRSchema = z.object({
  title: z.string().min(1),
  subtitle: z.string().optional(),
  meta: IRMetaSchema.optional(),
  sections: z.array(IRSectionSchema).min(1),
  sources: z.array(IRSourceSchema).default([]),
});

export type DeliverableIR = z.infer<typeof DeliverableIRSchema>;

/** 校验并规范化（补默认值）任意输入为 DeliverableIR；失败抛 ZodError */
export function parseDeliverableIR(input: unknown): DeliverableIR {
  return DeliverableIRSchema.parse(input);
}

/** 宽松解析：返回 { ok, ir | error }，便于 API 层返回 422 */
export function safeParseDeliverableIR(input: unknown): { ok: true; ir: DeliverableIR } | { ok: false; error: string } {
  const r = DeliverableIRSchema.safeParse(input);
  if (r.success) return { ok: true, ir: r.data };
  return { ok: false, error: r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ') };
}

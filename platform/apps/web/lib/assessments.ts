// 评估结论：zod schema、从对话提取（JSON 提示词，关联企业时按企业主成熟度模型的维度与等级）、落库（同维度更新，已确认须带 revisionReason）
import { z } from 'zod';
import type { MaturityModel } from '@digintel/core';
import { prisma, type Message, type Prisma } from '@digintel/db';
import { ApiError } from '@/lib/api';
import { streamChat, type ChatMessage } from '@/lib/llm/providers';
import { loadLlmConfig } from '@/lib/settings';

export const SCORE_MIN = 1;
export const SCORE_MAX = 5;
/** 通用五级（未关联企业时使用），与平台主成熟度模型「数智化成熟度模型」的等级名称一致 */
export const LEVEL_NAMES = ['起步级', '连接级', '数据驱动级', '智能协同级', '生态智能级'] as const;

export const EvidenceInputSchema = z.object({
  kind: z.enum(['message', 'document', 'manual']).default('manual'),
  ref: z.string().max(200).optional(),
  snippet: z.string().trim().min(1).max(2000),
});

export const AssessmentInputSchema = z.object({
  dimension: z.string().trim().min(1).max(100),
  score: z.number().min(SCORE_MIN).max(SCORE_MAX),
  level: z.string().trim().min(1).max(50),
  note: z.string().trim().max(1000).optional(),
  stageKey: z.string().max(100).optional(),
  status: z.enum(['draft', 'confirmed']).optional(),
  revisionReason: z.string().trim().max(500).optional(),
  evidence: z.array(EvidenceInputSchema).default([]),
  /** 该差距影响的企业成效名称（须是企业图谱中已有的 outcome 名） */
  outcomes: z.array(z.string().trim().min(1).max(100)).default([]),
});

export type AssessmentInput = z.infer<typeof AssessmentInputSchema>;
export type EvidenceInput = z.infer<typeof EvidenceInputSchema>;

/** 分数 → 等级标签（向下取整到 1–5 级，与本体的成熟度页签一致：2.4 分记为 L2，达到整数才晋级）；等级名称默认取通用五级，关联企业时取其主成熟度模型（数智化成熟度模型） */
export function levelOf(score: number, levelNames: readonly string[] = LEVEL_NAMES): string {
  const n = Math.min(5, Math.max(1, Math.floor(score)));
  return `L${n} ${levelNames[n - 1] ?? LEVEL_NAMES[n - 1]}`;
}

/** 模型输出 → 评估行（容错：分数越界则钳制，缺等级则按分数映射） */
const ExtractedSchema = z.object({
  assessments: z
    .array(
      z.object({
        dimension: z.string().trim().min(1).max(100),
        score: z.number(),
        level: z.string().optional(),
        note: z.string().optional(),
        evidence: z
          .array(
            z.object({
              kind: z.enum(['message', 'document', 'manual']).optional(),
              ref: z.string().optional(),
              snippet: z.string().default(''),
            }),
          )
          .optional(),
        outcomes: z.array(z.string()).optional(),
      }),
    )
    .default([]),
});

/** 从模型文本中提取 JSON 对象（容忍 ```json 围栏、前后说明文字，以及输出被截断时补全括号） */
export function parseExtractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new ApiError(422, 'EXTRACT_FAILED', '模型未返回评估结论 JSON');
  let body = text.slice(start, end + 1);
  try {
    return JSON.parse(body);
  } catch {
    /* 下面尝试修复截断 */
  }
  // 截断修复：丢掉最后一个不完整的对象，再按未闭合的括号栈补齐
  const lastObject = body.lastIndexOf('},{');
  if (lastObject > 0) body = `${body.slice(0, lastObject + 1)}]`;
  const stack: string[] = [];
  for (const ch of body) {
    if (ch === '{' || ch === '[') stack.push(ch);
    else if ((ch === '}' && stack.at(-1) === '{') || (ch === ']' && stack.at(-1) === '[')) stack.pop();
  }
  if (!stack.length) throw new ApiError(422, 'EXTRACT_FAILED', '模型返回的评估结论不是合法 JSON');
  body += stack.reverse().map((c) => (c === '[' ? ']' : '}')).join('');
  try {
    return JSON.parse(body);
  } catch {
    throw new ApiError(422, 'EXTRACT_FAILED', '模型返回的评估结论不是合法 JSON');
  }
}

/** 把模型输出规范化为 AssessmentInput[]（无结论返回空数组）；levelNames 用于按分数生成等级；传入 dimensions 时把维度归一到其中的名称，无法归入的结论丢弃并计入 dropped */
export function normalizeExtracted(raw: unknown, fallbackRef?: string, levelNames?: readonly string[], dimensions?: readonly string[]): { rows: AssessmentInput[]; dropped: number } {
  const parsed = ExtractedSchema.parse(raw);
  const rows: AssessmentInput[] = [];
  let dropped = 0;
  for (const a of parsed.assessments) {
    const score = Math.min(SCORE_MAX, Math.max(SCORE_MIN, Number(a.score) || SCORE_MIN));
    const dimension = dimensions ? matchDimensionName(a.dimension, dimensions) : a.dimension;
    if (!dimension) {
      dropped += 1;
      continue;
    }
    const evidence = (a.evidence ?? [])
      .filter((e) => e.snippet.trim())
      .map((e) => ({
        kind: e.kind ?? 'manual',
        ref: e.ref || (e.kind === 'message' ? fallbackRef : undefined),
        snippet: e.snippet.trim().slice(0, 2000),
      }));
    // 等级一律按分数映射（模型给出的等级名称可能来自其它标准）；成效去重、最多 6 项
    const outcomes = [...new Set((a.outcomes ?? []).map((s) => s.trim()).filter((s) => s && s.length <= 100))].slice(0, 6);
    rows.push(AssessmentInputSchema.parse({ dimension, score, level: levelOf(score, levelNames), note: a.note?.trim().slice(0, 60), evidence, outcomes }));
  }
  return { rows, dropped };
}

const DIM_SPLIT = /[与和及、/]/;

/** 维度名归一：精确 → 包含 → 二字词重合（如「数据质量」→「数据要素与治理」）；都不匹配返回 null */
export function matchDimensionName(name: string, dimensions: readonly string[]): string | null {
  const n = name.trim();
  const exact = dimensions.find((d) => d === n);
  if (exact) return exact;
  const contains = dimensions.find((d) => d.includes(n) || n.includes(d));
  if (contains) return contains;
  const grams = new Set<string>();
  for (const d of dimensions) {
    for (const raw of d.split(DIM_SPLIT)) {
      const part = raw.trim();
      if (part.length >= 2) grams.add(part);
      // 三字以上的词再加全部二字片段（如「战略与目标」→ 命中「数智战略」）
      for (let i = 0; i + 2 <= part.length; i += 1) grams.add(part.slice(i, i + 2));
    }
  }
  const scored = dimensions
    .map((d) => ({ d, hits: [...grams].filter((g) => d.includes(g) && n.includes(g)).length }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits);
  return scored[0]?.d ?? null;
}

function extractPrompt(levelNames: readonly string[], dimensionRule: string, example: string): string {
  return `你是咨询项目的评估结论整理助手。请从下面的项目对话中提取「评估结论」（维度评分）。
规则：
1. ${dimensionRule}
2. score 为 1–5 的数字（可带一位小数）；level 不需要输出，由系统按分数映射到：${levelNames.map((n, i) => `${i + 1}=L${i + 1} ${n}`).join('，')}。
3. note 为该维度的一句话结论（40 字内）。
4. evidence 每维度最多 1 条 {kind, ref, snippet}：kind 取 message（引用对话消息，ref 填该消息的 id）/ document / manual；snippet 不超过 60 字。
5. 同一维度只输出一条，取对话中最新给出的分数。只输出 JSON，不要输出其它内容，不要解释。格式：
${example}`;
}

const BASE_DIMENSION_RULE = '只提取对话中明确给出的评估维度与分数，不要编造';
const EMPTY_RULE = '；对话中没有评分结论时输出 {"assessments":[]}。';
const EXAMPLE = '{"assessments":[{"dimension":"数据要素与治理","score":3,"level":"L3 数据驱动级","note":"主数据已统一但标准未落地","evidence":[{"kind":"message","ref":"<消息id>","snippet":"……"}]}]}';

export const EXTRACT_SYSTEM_PROMPT = extractPrompt(LEVEL_NAMES, `${BASE_DIMENSION_RULE}${EMPTY_RULE}`, EXAMPLE);

/** 关联企业时按其主成熟度模型（维度 + 五级名称）提取 */
export function extractPromptFor(maturity?: MaturityModel): string {
  if (!maturity) return EXTRACT_SYSTEM_PROMPT;
  const dimensions = (maturity.dimensions ?? []).map((d) => d.name);
  const levelNames = maturity.levels.map((l) => l.name);
  const rule = `${BASE_DIMENSION_RULE}；dimension 必须是「${maturity.name}」的下列能力域之一：${dimensions.join('、')}${EMPTY_RULE}`;
  const example = JSON.stringify({ assessments: [{ dimension: dimensions[0] ?? '数据治理', score: 2, note: '……', evidence: [{ kind: 'message', ref: '<消息id>', snippet: '……' }] }] });
  return extractPrompt(levelNames, rule, example);
}

const LINK_MAX_OUTPUT_TOKENS = 400;

/** 成效关联提示词：为每条评估结论判断「差距影响哪些成效」，名称只能从企业成效清单中原样选用 */
export function linkOutcomesPrompt(rows: ReadonlyArray<Pick<AssessmentInput, 'dimension' | 'note'>>, outcomes: readonly string[]): string {
  return `你是咨询项目的评估结论整理助手。下面给出已有的评估结论、企业成效清单和项目对话记录。
请为每条评估结论判断：该维度的差距主要影响哪些企业成效（0–3 个）。名称只能从成效清单中原样选用；对话中没有依据的维度给空数组，不要编造。
只输出 JSON，不要输出其它内容，不要解释。格式：{"<维度名>": ["<成效名>", ...]}

# 评估结论
${rows.map((r) => `- ${r.dimension}：${r.note ?? '（无结论摘要）'}`).join('\n')}

# 成效清单
${outcomes.map((o) => `- ${o}`).join('\n')}`;
}

export async function linkOutcomes(
  messages: Pick<Message, 'id' | 'role' | 'content'>[],
  rows: ReadonlyArray<Pick<AssessmentInput, 'dimension' | 'note'>>,
  outcomes: readonly string[],
  signal: AbortSignal,
): Promise<Record<string, string[]>> {
  if (!rows.length || !outcomes.length) return {};
  const { text: transcript } = renderTranscript(messages, 20000);
  const config = await loadLlmConfig();
  const { text } = await streamChat(config, [{ role: 'system', content: linkOutcomesPrompt(rows, outcomes) }, { role: 'user', content: `# 项目对话记录\n${transcript}` }], signal, {}, { maxOutputTokens: LINK_MAX_OUTPUT_TOKENS });
  let parsed: unknown;
  try {
    parsed = parseExtractJson(text);
  } catch {
    return {};
  }
  const result: Record<string, string[]> = {};
  if (!parsed || typeof parsed !== 'object') return result;
  const dimensions = rows.map((r) => r.dimension);
  for (const [rawKey, names] of Object.entries(parsed as Record<string, unknown>)) {
    // 模型可能带上企业上下文里的序号前缀（「03 业务流程与场景」），按名称匹配回评估维度
    const dimension = dimensions.includes(rawKey) ? rawKey : matchDimensionName(rawKey, dimensions);
    if (!dimension || !Array.isArray(names)) continue;
    const hit = [...new Set(names.filter((n): n is string => typeof n === 'string').map((n) => matchDimensionName(n, outcomes)).filter((n): n is string => !!n))].slice(0, 3);
    if (hit.length) result[dimension] = hit;
  }
  return result;
}

/** 对话 → 带消息 id 标注的文本（供模型引用证据） */
export function renderTranscript(messages: Pick<Message, 'id' | 'role' | 'content'>[], maxChars = 60000): { text: string; userRefs: string[] } {
  const userRefs: string[] = [];
  const lines: string[] = [];
  for (const m of messages) {
    const tag = m.role === 'user' ? '用户' : '助手';
    const content = m.content.trim();
    if (!content) continue;
    lines.push(`[${tag} | id=${m.id}] ${content}`);
    if (m.role === 'user') userRefs.push(m.id);
  }
  let text = lines.join('\n\n');
  if (text.length > maxChars) text = text.slice(text.length - maxChars);
  return { text, userRefs };
}

/** 调用模型从对话中提取评估结论（已规范化，未落库）；maturity 为项目关联企业的成熟度模型；dropped 为无法归入模型维度的结论数 */
export async function extractAssessments(messages: Pick<Message, 'id' | 'role' | 'content'>[], signal: AbortSignal, maturity?: MaturityModel): Promise<{ rows: AssessmentInput[]; dropped: number; usage: { promptTokens: number; completionTokens: number } }> {
  const { text } = renderTranscript(messages);
  const config = await loadLlmConfig();
  const chat: ChatMessage[] = [
    { role: 'system', content: extractPromptFor(maturity) },
    { role: 'user', content: `# 项目对话记录\n\n${text}` },
  ];
  // 提取结果是小段 JSON，单独限制输出长度
  const { text: out, usage } = await streamChat(config, chat, signal, {}, { maxOutputTokens: EXTRACT_MAX_OUTPUT_TOKENS });
  return { ...normalizeExtracted(parseExtractJson(out), undefined, maturity?.levels.map((l) => l.name), maturity?.dimensions?.map((d) => d.name)), usage };
}

/** 提取结论的输出上限（token）：7 个维度 × 1 条证据的 JSON 约 600–900 token，留出余量避免截断 */
export const EXTRACT_MAX_OUTPUT_TOKENS = 1500;

type Tx = Prisma.TransactionClient | typeof prisma;

export interface UpsertOptions {
  stageKey?: string | null;
}

/**
 * 按维度 upsert；已确认的结论被修改（分数 / 等级 / 说明）时必须提供 revisionReason，否则 422，
 * 修改后状态回到 draft 需重新确认。传入的 evidence 仅在新建或修正时替换。
 */
export async function upsertAssessments(tx: Tx, projectId: string, rows: AssessmentInput[], opts: UpsertOptions = {}): Promise<string[]> {
  const ids: string[] = [];
  for (const row of rows) {
    const existing = await tx.assessment.findUnique({ where: { projectId_dimension: { projectId, dimension: row.dimension } }, include: { evidence: true } });
    if (!existing) {
      const created = await tx.assessment.create({
        data: {
          projectId,
          stageKey: row.stageKey ?? opts.stageKey ?? null,
          dimension: row.dimension,
          score: row.score,
          level: row.level,
          note: row.note,
          outcomes: row.outcomes,
          status: row.status ?? 'draft',
          evidence: { create: row.evidence.map((e) => ({ kind: e.kind, ref: e.ref ?? '', snippet: e.snippet })) },
        },
      });
      ids.push(created.id);
      continue;
    }
    const contentChanged = existing.score !== row.score || existing.level !== row.level || (row.note ?? undefined) !== undefined && existing.note !== row.note;
    const needsReason = existing.status === 'confirmed' && contentChanged;
    if (needsReason && !row.revisionReason) {
      throw new ApiError(422, 'REVISION_REASON_REQUIRED', `维度「${row.dimension}」已确认，修正须填写 revisionReason`);
    }
    const revised = contentChanged && existing.status === 'confirmed';
    const updated = await tx.assessment.update({
      where: { id: existing.id },
      data: {
        score: row.score,
        level: row.level,
        ...(row.note !== undefined ? { note: row.note } : {}),
        // 成效关联只增不清空：后续提取没给出成效时保留已有关联；补充成效不算修正评分
        ...(row.outcomes.length ? { outcomes: row.outcomes } : {}),
        ...(row.stageKey ? { stageKey: row.stageKey } : {}),
        ...(revised ? { status: 'draft', revisionReason: row.revisionReason } : {}),
        ...(row.status === 'confirmed' ? { status: 'confirmed' } : {}),
        ...(row.evidence.length
          ? { evidence: { deleteMany: {}, create: row.evidence.map((e) => ({ kind: e.kind, ref: e.ref ?? '', snippet: e.snippet })) } }
          : {}),
      },
    });
    ids.push(updated.id);
  }
  return ids;
}

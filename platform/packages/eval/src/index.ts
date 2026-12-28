// Skill 评测框架：用例加载 → 逐条运行（确定性断言 + 模型 rubric 评审）→ 聚合
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

// ── 类型 ────────────────────────────────────────────────────────────────────

export interface EvalRubricItem {
  criterion: string;
  weight: number;
}

export interface EvalCase {
  name: string;
  input: string;
  /** 输出必须包含的全部片段（大小写不敏感） */
  must_include: string[];
  /** 输出不得包含的任何片段 */
  must_exclude: string[];
  rubric: EvalRubricItem[];
}

export interface EvalCaseFile {
  skill: string;
  cases: EvalCase[];
}

export type EvalMessage = { role: 'system' | 'user'; content: string };

/** 由调用方注入的模型调用（同步返回完整文本） */
export type EvalLlm = (messages: EvalMessage[], signal?: AbortSignal) => Promise<string>;

export interface AssertionResult {
  type: 'include' | 'exclude';
  term: string;
  ok: boolean;
  /** 失败时的补充说明（如占位行统计） */
  detail?: string;
}

export interface RubricScore {
  criterion: string;
  weight: number;
  /** 1–5 分；解析失败记 0 */
  score: number;
}

export interface CaseResult {
  name: string;
  passed: boolean;
  assertions: AssertionResult[];
  scores: RubricScore[];
  /** rubric 加权均分（0–5） */
  rubricScore: number;
  reason: string;
  /** 模型评审输出无法解析时的说明 */
  reviewError?: string;
  output: string;
  latencyMs: number;
}

export interface EvalSummary {
  total: number;
  passed: number;
  failed: number;
  avgScore: number;
  results: CaseResult[];
}

export const RUBRIC_PASS_SCORE = 3;

// ── 用例加载 ────────────────────────────────────────────────────────────────

const caseSchema = z.object({
  name: z.string().min(1),
  input: z.string().min(1),
  must_include: z.array(z.string()).default([]),
  must_exclude: z.array(z.string()).default([]),
  rubric: z.array(z.object({ criterion: z.string().min(1), weight: z.number().positive().default(1) })).min(1),
});
const fileSchema = z.object({ skill: z.string().min(1), cases: z.array(caseSchema).min(1) });

/** 解析单个用例文件内容（YAML），结构不合法时抛错并带文件名 */
export function parseEvalFile(text: string, file = '<eval>'): EvalCaseFile {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (e) {
    throw new Error(`${file}: YAML 解析失败：${(e as Error).message}`);
  }
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`${file}: 用例结构不合法：${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return parsed.data;
}

/** 读取目录下全部 *.yaml 用例文件；目录不存在返回空数组 */
export async function loadEvalCases(dir: string): Promise<EvalCaseFile[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const files: EvalCaseFile[] = [];
  for (const name of names.filter((n) => /\.ya?ml$/i.test(n)).sort()) {
    files.push(parseEvalFile(await readFile(path.join(dir, name), 'utf8'), name));
  }
  return files;
}

// ── 确定性断言 ──────────────────────────────────────────────────────────────

/** 占位词：模型未完成分析时留下的模板槽位 */
export const PLACEHOLDER_TERMS = ['todo', 'tbd', 'fixme', 'xxx', '待补充', '待填写', '待完善', '待定'];
const isPlaceholder = (term: string) => PLACEHOLDER_TERMS.includes(term.trim().toLowerCase());
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 统计占位行：去掉 Markdown 标记与「标签：」后内容很短、且含独立占位词的行（如「| 访谈周期 | 待补充 |」）。
 * 「待补充信息清单」「待补充访谈后更新」等短语中的占位词不独立出现，不计。
 */
export function countPlaceholderLines(output: string, term: string): { placeholder: number; nonEmpty: number } {
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])(?:${term.split('|').map((t) => escapeRegExp(t.trim())).join('|')})([^\\p{L}\\p{N}]|$)`, 'iu');
  let placeholder = 0;
  let nonEmpty = 0;
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    nonEmpty += 1;
    const rest = line.replace(/[#>*`|]+/g, ' ').replace(/^\s*(?:[-*+]|\d+[.、)])\s*/, '').trim();
    const tail = /^[^:：]{1,20}[:：]\s*(.+)$/.exec(rest)?.[1] ?? rest;
    if (tail.length <= 24 && re.test(tail)) placeholder += 1;
  }
  return { placeholder, nonEmpty };
}

/** 占位行密集（占非空行一半以上，或 ≥ 3 行且 ≥ 10%）才视为模板未填写 */
export const isPlaceholderDense = (stat: { placeholder: number; nonEmpty: number }) =>
  stat.placeholder >= 1 && (stat.placeholder * 2 >= stat.nonEmpty || (stat.placeholder >= 3 && stat.placeholder * 10 >= stat.nonEmpty));

/**
 * 断言：must_include 不区分大小写做子串匹配；must_exclude 默认同样做子串匹配，
 * 词项支持「A|B」备选写法（如「现状|当前|基础」），任一备选命中即视为该词项命中。
 * 占位词（TODO / 待补充 等）只在占位行密集时判失败：多个 Skill 要求对输入未提供的事实标注「待补充」，
 * 这是规范行为，不应与「用占位符代替分析」混为一谈。
 */
export function checkAssertions(output: string, c: Pick<EvalCase, 'must_include' | 'must_exclude'>): AssertionResult[] {
  const hay = output.toLowerCase();
  const hit = (term: string) => term.split('|').some((t) => !!t.trim() && hay.includes(t.trim().toLowerCase()));
  return [
    ...c.must_include.map((term) => ({ type: 'include' as const, term, ok: hit(term) })),
    ...c.must_exclude.map((term) => {
      const present = hit(term);
      if (!isPlaceholder(term)) return { type: 'exclude' as const, term, ok: !present };
      if (!present) return { type: 'exclude' as const, term, ok: true };
      const stat = countPlaceholderLines(output, term);
      const dense = isPlaceholderDense(stat);
      return { type: 'exclude' as const, term, ok: !dense, detail: dense ? `占位行 ${stat.placeholder}/${stat.nonEmpty}（过半，或 ≥ 3 行且 ≥ 10%，判定为未填写模板）` : `占位行 ${stat.placeholder}/${stat.nonEmpty}，未达模板阈值` };
    }),
  ];
}

// ── 模型评审 ────────────────────────────────────────────────────────────────

export function reviewPrompt(c: EvalCase, output: string): EvalMessage[] {
  return [
    {
      role: 'system',
      content:
        '你是严格的方法论评审员。按给定 rubric 为模型输出逐项打分（1–5 分整数：1=完全未体现，3=基本达到，5=充分且专业），' +
        '只输出一个 JSON 对象（不要 Markdown 围栏或其它说明），格式：{"scores":[{"criterion":"<原样复制评审标准中的条目，不得缩写或改写>","score":<1-5 整数>}],"reason":"<一句话总评>"}。' +
        'scores 必须覆盖全部评审标准条目。',
    },
    {
      role: 'user',
      content: [
        '# 评审标准',
        ...c.rubric.map((r) => `- ${r.criterion}（权重 ${r.weight}）`),
        '',
        '# 用户输入',
        c.input,
        '',
        '# 模型输出',
        output,
      ].join('\n'),
    },
  ];
}

/** 评审输出无法解析时的重试提示：附上上次输出，要求只返回合规 JSON */
export function reviewRetryPrompt(c: EvalCase, output: string, previous: string): EvalMessage[] {
  const messages = reviewPrompt(c, output);
  messages[0].content += `\n你上一次的输出无法解析，请重新输出：只包含上述格式的 JSON 对象，scores 覆盖全部 ${c.rubric.length} 条评审标准。\n上一次输出：${previous.replace(/\s+/g, ' ').slice(0, 300)}`;
  return messages;
}

/** 容错解析评审输出：JSON（容忍围栏 / 杂文 / 尾逗号 / 一层嵌套 / 映射写法）→ 键值对兜底；缺失的 criterion 记 0 分并标记错误 */
export function parseReview(text: string, rubric: EvalRubricItem[]): { scores: RubricScore[]; reason: string; error?: string } {
  const zeros = () => rubric.map((r) => ({ criterion: r.criterion, weight: r.weight, score: 0 }));
  const extracted = extractReview(text);
  if (!extracted) {
    const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 80);
    return { scores: zeros(), reason: '', error: `评审输出无法解析为 JSON${snippet ? `：「${snippet}」` : ''}，按 0 分计` };
  }
  // 仅接受 1–5 的整数（小数四舍五入）；越界 / 非数字视为未覆盖（0 分并记录）
  const valid = extracted.items.filter((s) => Number.isInteger(s.score) && s.score >= 1 && s.score <= 5);
  // 条目匹配：评审模型可能原样回传提示词中带权重的条目（如「…（权重 3）」）、调整空白或缩写条目，
  // 因此依次精确匹配、规范化匹配、包含匹配；仍不匹配且条目数一致时按顺序对应
  const norm = (s: string) => s.replace(/（/g, '(').replace(/）/g, ')').replace(/\s+/g, '').replace(/\(权重:?\d+(\.\d+)?\)$/i, '');
  const pick = (r: EvalRubricItem, i: number) => {
    const a = norm(r.criterion);
    return (
      valid.find((g) => g.criterion === r.criterion)?.score
      ?? valid.find((g) => g.criterion && norm(g.criterion) === a)?.score
      ?? valid.find((g) => {
        const b = norm(g.criterion);
        return a.length >= 6 && b.length >= 6 && (a.includes(b) || b.includes(a));
      })?.score
      ?? (valid.length === rubric.length ? valid[i]?.score : undefined)
    );
  };
  const missing = rubric.filter((r, i) => pick(r, i) === undefined);
  return {
    scores: rubric.map((r, i) => ({ criterion: r.criterion, weight: r.weight, score: pick(r, i) ?? 0 })),
    reason: extracted.reason,
    error: missing.length ? `评审未覆盖条目：${missing.map((m) => m.criterion).join('、')}（按 0 分计）` : undefined,
  };
}

interface ReviewItem {
  criterion: string;
  score: number;
}

const CRITERION_KEYS = ['criterion', 'criteria', 'item', 'name', '标准', '条目'];
const SCORE_KEYS = ['score', 'rating', 'points', 'point', '分数', '评分'];
const REASON_KEYS = ['reason', 'reasoning', 'summary', 'comment', '总评', '理由'];

const pickKey = (obj: Record<string, unknown>, keys: string[]) => keys.find((k) => obj[k] !== undefined && obj[k] !== null);

/** 评分值归一：数字 / 数字字符串（如 "4"、"4分"）→ 四舍五入整数；其余 NaN */
function toScore(v: unknown): number {
  const n = typeof v === 'string' ? parseFloat(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? Math.round(n) : NaN;
}

function normalizeItem(raw: unknown): ReviewItem | null {
  if (typeof raw === 'number') return { criterion: '', score: toScore(raw) };
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const ck = pickKey(o, CRITERION_KEYS);
  const sk = pickKey(o, SCORE_KEYS);
  const criterion = ck ? String(o[ck]) : '';
  const score = sk ? toScore(o[sk]) : NaN;
  return criterion || Number.isFinite(score) ? { criterion, score } : null;
}

/** 宽松 JSON：截取首 `{` 到末 `}`，失败时去掉尾逗号重试 */
function parseJsonLenient(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  const body = text.slice(start, end + 1);
  for (const candidate of [body, body.replace(/,\s*([}\]])/g, '$1')]) {
    try {
      const json = JSON.parse(candidate);
      if (json && typeof json === 'object' && !Array.isArray(json)) return json as Record<string, unknown>;
    } catch {
      /* 尝试下一种 */
    }
  }
  return null;
}

/** 从评审文本提取评分条目：scores 可为数组、映射（{条目: 分数}）或嵌套在 result / review / data 下；无 JSON 时按 "criterion"/"score" 键值对兜底 */
export function extractReview(text: string): { items: ReviewItem[]; reason: string } | null {
  const json = parseJsonLenient(text);
  if (json) {
    const container = [json, json.result, json.review, json.data, json.evaluation].find(
      (o) => !!o && typeof o === 'object' && 'scores' in (o as Record<string, unknown>) && !Array.isArray(o),
    ) as Record<string, unknown> | undefined;
    const raw = container?.scores;
    let items: ReviewItem[] = [];
    if (Array.isArray(raw)) items = raw.map(normalizeItem).filter((x): x is ReviewItem => !!x);
    else if (raw && typeof raw === 'object') {
      items = Object.entries(raw as Record<string, unknown>)
        .map(([criterion, v]) => normalizeItem(typeof v === 'object' && v ? { ...v, criterion } : { criterion, score: v }))
        .filter((x): x is ReviewItem => !!x);
    }
    if (items.length) {
      const rk = pickKey(json, REASON_KEYS) ?? (container ? pickKey(container, REASON_KEYS) : undefined);
      const reason = rk ? json[rk] ?? container?.[rk] : undefined;
      return { items, reason: typeof reason === 'string' ? reason : '' };
    }
  }
  // 兜底：输出被截断或夹杂说明时，按 "criterion" / "score" 键值对抓取（兼容两种键顺序）
  const pairs = [
    ...text.matchAll(/"(?:criterion|criteria|item|name)"\s*:\s*"([^"]+)"\s*,\s*"(?:score|rating|points)"\s*:\s*"?([\d.]+)/g),
  ].map((m) => ({ criterion: m[1], score: toScore(m[2]) }));
  const reversed = [
    ...text.matchAll(/"(?:score|rating|points)"\s*:\s*"?([\d.]+)"?\s*,\s*"(?:criterion|criteria|item|name)"\s*:\s*"([^"]+)"/g),
  ].map((m) => ({ criterion: m[2], score: toScore(m[1]) }));
  const items = pairs.length >= reversed.length ? pairs : reversed;
  return items.length ? { items, reason: '' } : null;
}

export function weightedScore(scores: RubricScore[]): number {
  const totalWeight = scores.reduce((s, x) => s + x.weight, 0);
  if (!totalWeight) return 0;
  return scores.reduce((s, x) => s + x.score * x.weight, 0) / totalWeight;
}

// 知识检索回归评测（用例加载 + 命中判定），与 Skill 评测共用 EvalRun 落库
export * from './retrieval.js';

// ── 运行与聚合 ──────────────────────────────────────────────────────────────

export interface RunEvalInput {
  cases: EvalCase[];
  /** 组装好的 Skill 系统提示词 */
  systemPrompt: string;
  llm: EvalLlm;
  signal?: AbortSignal;
  /** 每完成一条用例回调一次 */
  onCase?: (result: CaseResult, index: number) => void | Promise<void>;
}

export async function runEval(input: RunEvalInput): Promise<EvalSummary> {
  const results: CaseResult[] = [];
  for (let i = 0; i < input.cases.length; i++) {
    input.signal?.throwIfAborted();
    const c = input.cases[i];
    const t0 = Date.now();
    const output = await input.llm([{ role: 'system', content: input.systemPrompt }, { role: 'user', content: c.input }], input.signal);
    const reviewRaw = await input.llm(reviewPrompt(c, output), input.signal);
    let review = parseReview(reviewRaw, c.rubric);
    if (review.error) {
      // 评审输出不合规（无法解析 / 未覆盖条目）时重试一次，仍不合规则保留得分较高的一次
      const retried = parseReview(await input.llm(reviewRetryPrompt(c, output, reviewRaw), input.signal), c.rubric);
      if (!retried.error || weightedScore(retried.scores) > weightedScore(review.scores)) review = retried;
    }
    const rubricScore = weightedScore(review.scores);
    const assertions = checkAssertions(output, c);
    const passed = assertions.every((a) => a.ok) && rubricScore >= RUBRIC_PASS_SCORE;
    const result: CaseResult = {
      name: c.name,
      passed,
      assertions,
      scores: review.scores,
      rubricScore,
      reason: review.reason,
      reviewError: review.error,
      output,
      latencyMs: Date.now() - t0,
    };
    results.push(result);
    await input.onCase?.(result, i);
  }
  return aggregate(results);
}

export function aggregate(results: CaseResult[]): EvalSummary {
  const passed = results.filter((r) => r.passed).length;
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    avgScore: results.length ? results.reduce((s, r) => s + r.rubricScore, 0) / results.length : 0,
    results,
  };
}

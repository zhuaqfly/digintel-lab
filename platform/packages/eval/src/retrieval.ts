// 知识检索回归评测：用例（问题 → 期望 / 排除命中的知识标题）加载与判定；检索本身由调用方注入，本文件为纯函数便于单测
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

// ── 类型 ────────────────────────────────────────────────────────────────────

export interface RetrievalCase {
  name: string;
  query: string;
  /** 期望出现在结果中的条目：任一命中的标题包含该子串（不区分大小写）即满足；全部满足才通过 */
  expectTitles: string[];
  /** 不得出现在结果中的条目标题（子串匹配） */
  excludeTitles: string[];
}

/** 结果中的一条命中（只保留判定与展示所需字段） */
export interface RetrievalHit {
  id: string;
  title: string;
  source: string;
  kind: string;
  score: number;
  /** 混合检索时的得分拆解（关键词原始得分 / 向量得分，均含类型与主题域加权）；仅关键词检索的旧运行无此字段 */
  parts?: { keyword: number | null; vector: number | null };
}

export interface RetrievalExpectation {
  title: string;
  /** 命中名次（1 起）；未命中为 null */
  rank: number | null;
}

export interface RetrievalCaseResult {
  name: string;
  query: string;
  passed: boolean;
  /** 与用例 expectTitles 顺序一致 */
  expect: RetrievalExpectation[];
  /** 不应出现却出现在结果中的标题 */
  unexpected: string[];
  hits: RetrievalHit[];
  latencyMs: number;
}

export interface RetrievalEvalSummary {
  total: number;
  passed: number;
  failed: number;
  /** 0–5：通过用例占比 × 5（与 Skill 评测同量纲，便于历史趋势对比） */
  avgScore: number;
  results: RetrievalCaseResult[];
  latencyMs: number;
}

// ── 用例加载 ────────────────────────────────────────────────────────────────

const caseSchema = z.object({
  name: z.string().trim().min(1),
  query: z.string().trim().min(1),
  expect_titles: z.array(z.string().trim().min(1)).min(1),
  exclude_titles: z.array(z.string().trim().min(1)).default([]),
});
const fileSchema = z.object({ cases: z.array(caseSchema).min(1) });

/** 解析检索用例文件（YAML），结构不合法时抛错并带文件名 */
export function parseRetrievalFile(text: string, file = '<retrieval>'): RetrievalCase[] {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (e) {
    throw new Error(`${file}: YAML 解析失败：${(e as Error).message}`);
  }
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`${file}: 检索用例结构不合法：${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return parsed.data.cases.map((c) => ({ name: c.name, query: c.query, expectTitles: c.expect_titles, excludeTitles: c.exclude_titles }));
}

/** 读取目录下全部 *.yaml 检索用例（按文件名排序后合并）；目录不存在返回空数组 */
export async function loadRetrievalCases(dir: string): Promise<RetrievalCase[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const cases: RetrievalCase[] = [];
  for (const name of names.filter((n) => /\.ya?ml$/i.test(n)).sort()) {
    cases.push(...parseRetrievalFile(await readFile(path.join(dir, name), 'utf8'), name));
  }
  return cases;
}

// ── 判定与聚合 ──────────────────────────────────────────────────────────────

/** 标题包含期望子串（不区分大小写） */
const titleHas = (title: string, expected: string) => title.toLowerCase().includes(expected.toLowerCase());

/** 判定单条用例：期望标题全部出现在结果中（记录各自名次）且排除标题均未出现即通过 */
export function evaluateRetrievalCase(c: RetrievalCase, hits: RetrievalHit[], latencyMs: number): RetrievalCaseResult {
  const rankOf = (title: string) => {
    const i = hits.findIndex((h) => titleHas(h.title, title));
    return i < 0 ? null : i + 1;
  };
  const expect = c.expectTitles.map((title) => ({ title, rank: rankOf(title) }));
  const unexpected = c.excludeTitles.filter((t) => hits.some((h) => titleHas(h.title, t)));
  const passed = expect.every((e) => e.rank !== null) && unexpected.length === 0;
  return { name: c.name, query: c.query, passed, expect, unexpected, hits, latencyMs };
}

/** 聚合：均分 = 通过用例占比 × 5 */
export function aggregateRetrieval(results: RetrievalCaseResult[]): RetrievalEvalSummary {
  const total = results.length;
  const passed = results.filter((r) => r.passed).length;
  return {
    total,
    passed,
    failed: total - passed,
    avgScore: total ? Math.round((5 * passed * 100) / total) / 100 : 0,
    results,
    latencyMs: results.reduce((s, r) => s + r.latencyMs, 0),
  };
}

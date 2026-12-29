// Skill 评测：以 SKILL.md 正文为系统提示逐条运行用例（确定性断言 + 模型 rubric 评审），结果落 EvalRun，token 用量落 UsageRecord
import type { ContentCatalog } from '@digintel/core';
import { loadEvalCases, loadRetrievalCases, runEval, type CaseResult, type EvalCaseFile, type EvalLlm, type EvalSummary, type RetrievalCase, type RetrievalEvalSummary } from '@digintel/eval';
import { prisma } from '@digintel/db';
import { ApiError, toJson } from '@/lib/api';
import { getEffectiveCatalog } from '@/lib/capabilities';
import { isTransientLlmError, streamChat, type ChatMessage, type TokenUsage } from '@/lib/llm/providers';
import { estimateCost, type Price } from '@/lib/llm/pricing';
import { getSettings, llmConfigFrom } from '@/lib/settings';
import { getRegistry } from '@/lib/registry';
import { evalCasesDir, loadEvalCaseCounts, retrievalCasesDir } from '@/lib/eval-cases';
import { RETRIEVAL_EVAL_ID, RETRIEVAL_EVAL_MODEL, retrievalHitIds, retrievalRunStamp, runRetrievalEval, serializeRetrievalRun, type RetrievalRunRow } from '@/lib/kb/retrieval-eval';
import { isRetrievalRunStale, loadRetrievalFingerprints, loadRetrievalGateInput } from '@/lib/marketplace';

export { evalCasesDir, isTransientLlmError };

async function withTransientRetry<T>(fn: () => Promise<T>, signal: AbortSignal | undefined, retries = 2): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (attempt >= retries || signal?.aborted || !isTransientLlmError(e)) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
}

export interface EvalSkillRow {
  id: string;
  name: string;
  description: string;
  cases: { name: string; rubric: { criterion: string; weight: number }[] }[];
}

/** 目录中具备评测用例（capabilities/evals/<skillId>.yaml）的 Skill */
export async function listEvalSkills(): Promise<EvalSkillRow[]> {
  const { catalog } = await getRegistry();
  const files = await loadEvalCases(evalCasesDir());
  return files.flatMap((f) => {
    const skill = catalog.skills.get(f.skill);
    return skill && !skill.internal ? [{ id: skill.id, name: skill.name, description: skill.description, cases: f.cases.map((c) => ({ name: c.name, rubric: c.rubric })) }] : [];
  });
}

export interface EvalCoverage {
  /** 目录 Skill 总数（不含 internal 平台工具） */
  total: number;
  /** 具备用例的 Skill 数 */
  evaluable: number;
  /** 尚无用例的 Skill（无法通过发布门禁） */
  missing: { id: string; name: string; domain: string | null }[];
}

/** 评测覆盖总览：目录 Skill（不含 internal 平台工具）中有用例 / 无用例 */
export async function evalCoverage(): Promise<EvalCoverage> {
  const { catalog } = await getRegistry();
  const counts = await loadEvalCaseCounts();
  const skills = [...catalog.skills.values()].filter((s) => !s.internal);
  const has = (id: string) => (counts.get(id) ?? 0) > 0;
  return { total: skills.length, evaluable: skills.filter((s) => has(s.id)).length, missing: skills.filter((s) => !has(s.id)).map((s) => ({ id: s.id, name: s.name, domain: s.domain })) };
}

/** 把 SKILL.md 正文包装为系统提示 */
export function buildSkillPrompt(skill: { name: string; body: string }): string {
  return [`你是资深咨询顾问，请严格运用以下方法论（Skill：${skill.name}）回答用户问题，输出结构清晰、有数据与事实支撑的中文分析。`, '', skill.body].join('\n');
}

export interface SkillEvalResult {
  skillId: string;
  /** 评测时所用 Skill 正文版本（有效目录版本；发布门禁比对用） */
  skillVersion: string;
  provider: string;
  model: string;
  file: EvalCaseFile;
  summary: EvalSummary;
  usage: TokenUsage;
  latencyMs: number;
  /** 成本估算所用单价表（/admin/settings） */
  prices: Record<string, Price>;
}

export interface RunSkillEvalInput {
  skillId: string;
  /** 仅运行指定名称的用例；缺省运行全部 */
  caseNames?: string[];
  signal?: AbortSignal;
  onCase?: (result: CaseResult, index: number) => void | Promise<void>;
  /** 指定目录（如发布流程评测待发布的目录版本）；缺省使用有效目录（目录 + 已发布快照） */
  catalog?: ContentCatalog;
}

export async function runSkillEval(input: RunSkillEvalInput): Promise<SkillEvalResult> {
  const catalog = input.catalog ?? (await getEffectiveCatalog());
  const skill = catalog.skills.get(input.skillId);
  if (!skill) throw new ApiError(404, 'SKILL_NOT_FOUND', `Skill 不存在：${input.skillId}`);
  const file = (await loadEvalCases(evalCasesDir())).find((f) => f.skill === input.skillId);
  if (!file) throw new ApiError(404, 'EVAL_CASES_NOT_FOUND', `Skill「${skill.name}」尚无评测用例`);
  const cases = input.caseNames?.length ? file.cases.filter((c) => input.caseNames!.includes(c.name)) : file.cases;
  if (!cases.length) throw new ApiError(422, 'CASE_NOT_FOUND', '指定的用例不存在');

  const settings = await getSettings();
  const config = llmConfigFrom(settings);
  const usage: TokenUsage = { promptTokens: 0, completionTokens: 0 };
  const llm: EvalLlm = async (messages, signal) => {
    const r = await withTransientRetry(() => streamChat(config, messages as ChatMessage[], signal ?? new AbortController().signal), signal);
    usage.promptTokens += r.usage.promptTokens;
    usage.completionTokens += r.usage.completionTokens;
    return r.text;
  };
  const started = Date.now();
  const summary = await runEval({ cases, systemPrompt: buildSkillPrompt(skill), llm, signal: input.signal, onCase: input.onCase });
  return { skillId: skill.id, skillVersion: skill.version, provider: config.provider, model: config.model, file, summary, usage, latencyMs: Date.now() - started, prices: settings.llm.prices };
}

/** 落库：EvalRun（含逐例结果与 Skill 版本）；传入 userId 时同时记录 UsageRecord */
export async function saveEvalRun(result: SkillEvalResult, userId?: string) {
  return prisma.$transaction(async (tx) => {
    const run = await tx.evalRun.create({
      data: {
        skillId: result.skillId,
        skillVersion: result.skillVersion,
        model: result.model,
        passed: result.summary.passed,
        failed: result.summary.failed,
        avgScore: result.summary.avgScore,
        results: toJson(result.summary.results),
      },
    });
    if (userId) {
      await tx.usageRecord.create({
        data: { userId, purpose: 'eval', skillId: run.skillId, provider: result.provider, model: result.model, promptTokens: result.usage.promptTokens, completionTokens: result.usage.completionTokens, cost: estimateCost(result.model, result.usage, result.prices), latencyMs: result.latencyMs },
      });
    }
    return run;
  });
}

/** 落库：知识检索回归结果（EvalRun.skillId = retrieval，skillVersion = retrievalRunStamp 组装的 cfg:<检索配置指纹>|kb:<命中条目内容指纹>，均分 = 通过占比 × 5；不调用模型，不记 UsageRecord） */
export async function saveRetrievalEvalRun(summary: RetrievalEvalSummary, stamp: string) {
  return prisma.evalRun.create({
    data: { skillId: RETRIEVAL_EVAL_ID, skillVersion: stamp, model: RETRIEVAL_EVAL_MODEL, passed: summary.passed, failed: summary.failed, avgScore: summary.avgScore, results: toJson(summary.results) },
  });
}

/** 运行检索回归并按命中条目的当前内容指纹落库（评测页手动运行与全局知识变更后的自动重跑共用）；不调用模型 */
export async function runAndSaveRetrievalEval(cases: RetrievalCase[], signal?: AbortSignal): Promise<RetrievalRunRow> {
  // 运行后按实际命中的条目记录内容指纹（检索配置指纹一并记录）：门禁据此判断运行后配置 / 命中条目是否变更
  const summary = await runRetrievalEval(cases, { signal });
  const { fingerprint, corpusFingerprint } = await loadRetrievalFingerprints(retrievalHitIds(summary.results));
  return serializeRetrievalRun(await saveRetrievalEvalRun(summary, retrievalRunStamp(fingerprint, corpusFingerprint)));
}

/** 自动重跑结果：skipped = 尚无检索回归用例；unchanged = 启动索引时知识与用例 / 配置均无变化，最近一次运行仍有效；done = 已生成运行记录；error = 运行或落库失败（门禁保持阻断，需管理员在评测页手动重跑） */
export type RetrievalRerunResult = { status: 'skipped' } | { status: 'unchanged' } | { status: 'done'; run: RetrievalRunRow } | { status: 'error'; error: string };

/**
 * 全局知识（重新）索引 / 清理失效条目后自动重跑检索回归，使门禁按最新内容判定而无需手动运行；不抛出（索引已完成，失败只返回原因）。
 * knowledgeChanged = false（启动索引前后全局条目无新增 / 修改 / 删除）且最近一次运行未过期（用例数 / 检索配置 / 命中条目指纹一致，见 isRetrievalRunStale）时跳过，避免每次启动都新增运行记录；
 * 质量不达标（失败数 / 均分）不算过期——内容未变时重跑结果相同。
 */
export async function rerunRetrievalEval(opts: { knowledgeChanged?: boolean } = {}): Promise<RetrievalRerunResult> {
  try {
    const cases = await loadRetrievalCases(retrievalCasesDir());
    if (!cases.length) return { status: 'skipped' };
    if (opts.knowledgeChanged === false && !isRetrievalRunStale(await loadRetrievalGateInput())) return { status: 'unchanged' };
    return { status: 'done', run: await runAndSaveRetrievalEval(cases) };
  } catch (e) {
    return { status: 'error', error: e instanceof Error ? e.message : String(e) };
  }
}

export function serializeEvalRun(run: { id: string; skillId: string; skillVersion: string | null; model: string; passed: number; failed: number; avgScore: number; results: unknown; createdAt: Date }) {
  return { id: run.id, skillId: run.skillId, skillVersion: run.skillVersion, model: run.model, passed: run.passed, failed: run.failed, avgScore: run.avgScore, results: (run.results as unknown as CaseResult[] | null) ?? [], createdAt: run.createdAt };
}

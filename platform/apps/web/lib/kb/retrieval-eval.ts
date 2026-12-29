// 知识检索回归：按当前检索配置（topK / 同义词 / 类型权重）在全局范围逐条检索并判定；不调用模型，结果落 EvalRun
// （skillId = retrieval，skillVersion = cfg:<检索配置指纹>|kb:<命中条目内容指纹>，见 retrievalRunStamp）
import { aggregateRetrieval, evaluateRetrievalCase, type RetrievalCase, type RetrievalCaseResult, type RetrievalEvalSummary, type RetrievalHit } from '@digintel/eval';
import { searchKnowledge } from './search';

/** 检索回归在 EvalRun 中的 skillId（非真实 Skill：Skill 门禁按 Skill id 查最近评测，天然忽略它；检索门禁见 lib/marketplace 的 evaluateRetrievalGate） */
export const RETRIEVAL_EVAL_ID = 'retrieval';
/** EvalRun.model：记录检索方式 */
export const RETRIEVAL_EVAL_MODEL = 'keyword';
/** EvalRun.skillVersion 第一段的前缀：cfg:<运行时检索配置指纹>（指纹见 lib/marketplace 的 retrievalConfigFingerprint） */
export const RETRIEVAL_CONFIG_PREFIX = 'cfg:';
/** EvalRun.skillVersion 两段之间的分隔符 */
export const RETRIEVAL_STAMP_SEPARATOR = '|';
/** EvalRun.skillVersion 第二段的前缀：kb:<运行时命中条目的内容指纹>（指纹见 lib/marketplace 的 retrievalCorpusFingerprint）；门禁据此判断运行后检索配置 / 命中条目是否变更 */
export const RETRIEVAL_CORPUS_PREFIX = 'kb:';

/** 组装检索回归运行的 skillVersion：cfg:<检索配置指纹>|kb:<命中条目内容指纹> */
export function retrievalRunStamp(configFingerprint: string, corpusFingerprint: string): string {
  return RETRIEVAL_CONFIG_PREFIX + configFingerprint + RETRIEVAL_STAMP_SEPARATOR + RETRIEVAL_CORPUS_PREFIX + corpusFingerprint;
}

/** 某次检索回归实际命中的知识条目 id（出现在任一用例 topK 结果中；去重）。results 为运行汇总的逐例结果或 EvalRun.results */
export function retrievalHitIds(results: unknown): string[] {
  const list = (results as unknown as RetrievalCaseResult[] | null) ?? [];
  return [...new Set(list.flatMap((r) => r.hits.map((h) => h.id)))];
}

export interface RetrievalRunRow {
  id: string;
  passed: number;
  failed: number;
  avgScore: number;
  results: RetrievalCaseResult[];
  createdAt: string;
}

/** 逐条检索并判定；onCase 每完成一条回调一次 */
export async function runRetrievalEval(cases: RetrievalCase[], opts: { signal?: AbortSignal; onCase?: (r: RetrievalCaseResult, index: number) => void } = {}): Promise<RetrievalEvalSummary> {
  const results: RetrievalCaseResult[] = [];
  for (let i = 0; i < cases.length; i++) {
    opts.signal?.throwIfAborted();
    const t0 = Date.now();
    const hits: RetrievalHit[] = (await searchKnowledge({ query: cases[i].query })).map(({ id, title, source, kind, score, parts }) => ({ id, title, source, kind, score, parts }));
    const r = evaluateRetrievalCase(cases[i], hits, Date.now() - t0);
    results.push(r);
    opts.onCase?.(r, i);
  }
  return aggregateRetrieval(results);
}

export function serializeRetrievalRun(run: { id: string; passed: number; failed: number; avgScore: number; results: unknown; createdAt: Date }): RetrievalRunRow {
  return { id: run.id, passed: run.passed, failed: run.failed, avgScore: run.avgScore, results: (run.results as unknown as RetrievalCaseResult[] | null) ?? [], createdAt: run.createdAt.toISOString() };
}

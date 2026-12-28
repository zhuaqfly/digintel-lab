// 评测用例计数（发布管理与能力目录共用；独立于 lib/evals 以避免 marketplace → evals → capabilities → marketplace 的循环依赖）
import { loadEvalCases } from '@digintel/eval';
import { capabilitiesDir } from '@/lib/registry';
import path from 'node:path';

export const evalCasesDir = () => path.join(capabilitiesDir(), 'evals');
/** 知识检索回归用例目录（子目录，loadEvalCases 只读顶层 *.yaml，不会把它当作 Skill 用例解析） */
export const retrievalCasesDir = () => path.join(evalCasesDir(), 'retrieval');

/** Skill id → 用例数（capabilities/evals/<skillId>.yaml） */
export async function loadEvalCaseCounts(): Promise<Map<string, number>> {
  const files = await loadEvalCases(evalCasesDir());
  return new Map(files.map((f) => [f.skill, f.cases.length]));
}

// 知识检索回归（仅管理员）：GET 用例 + 历史运行；POST 按当前检索配置运行全部用例并落 EvalRun（skillId = retrieval，skillVersion = cfg:<检索配置指纹>|kb:<命中条目内容指纹>；不参与 Skill 门禁，但作为独立门禁阻断项目类型启动与能力发布）
import { loadRetrievalCases } from '@digintel/eval';
import { prisma } from '@digintel/db';
import { ApiError, handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { retrievalCasesDir } from '@/lib/eval-cases';
import { saveRetrievalEvalRun } from '@/lib/evals';
import { RETRIEVAL_EVAL_ID, retrievalHitIds, retrievalRunStamp, runRetrievalEval, serializeRetrievalRun } from '@/lib/kb/retrieval-eval';
import { loadRetrievalFingerprints } from '@/lib/marketplace';

export const dynamic = 'force-dynamic';

export const GET = handle(async () => {
  await requireAdmin();
  const [cases, runs] = await Promise.all([
    loadRetrievalCases(retrievalCasesDir()),
    prisma.evalRun.findMany({ where: { skillId: RETRIEVAL_EVAL_ID }, orderBy: { createdAt: 'desc' }, take: 20 }),
  ]);
  return json({ cases, runs: runs.map(serializeRetrievalRun) });
});

export const POST = handle(async (req) => {
  await requireAdmin();
  const cases = await loadRetrievalCases(retrievalCasesDir());
  if (!cases.length) throw new ApiError(404, 'EVAL_CASES_NOT_FOUND', '尚无检索回归用例（capabilities/evals/retrieval/*.yaml）');
  // 运行后按实际命中的条目记录内容指纹（检索配置指纹一并记录）：门禁据此判断运行后配置 / 命中条目是否变更
  const summary = await runRetrievalEval(cases, { signal: req.signal });
  const { fingerprint, corpusFingerprint } = await loadRetrievalFingerprints(retrievalHitIds(summary.results));
  return json({ run: serializeRetrievalRun(await saveRetrievalEvalRun(summary, retrievalRunStamp(fingerprint, corpusFingerprint))) });
});

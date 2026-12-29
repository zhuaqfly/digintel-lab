// 可评测的 Skill 列表（含用例名与 rubric）、覆盖总览、每个 Skill 的门禁状态（最近评测 / 是否过门禁 / 阻断的项目类型）与知识检索回归门禁；仅管理员
import { handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { evalCoverage, listEvalSkills } from '@/lib/evals';
import { loadGateContext, loadRetrievalGateStatus, loadSkillGateStatuses } from '@/lib/project-type-gate';

export const GET = handle(async () => {
  await requireAdmin();
  const ctx = await loadGateContext();
  const [skills, coverage, status, retrievalGate] = await Promise.all([listEvalSkills(), evalCoverage(), loadSkillGateStatuses(ctx), loadRetrievalGateStatus(ctx)]);
  return json({ skills, coverage, status, retrievalGate });
});

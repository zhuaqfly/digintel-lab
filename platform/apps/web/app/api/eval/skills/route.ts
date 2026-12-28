// 可评测的 Skill 列表（含用例名与 rubric）与覆盖总览；仅管理员
import { handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { evalCoverage, listEvalSkills } from '@/lib/evals';

export const GET = handle(async () => {
  await requireAdmin();
  const [skills, coverage] = await Promise.all([listEvalSkills(), evalCoverage()]);
  return json({ skills, coverage });
});

// 评测运行记录：GET 列表（仅管理员，不含知识检索回归——它由 /api/eval/retrieval 单独管理）；POST 运行评测并以 SSE 推送 case（逐例结果）/ done（汇总）
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { listEvalSkills, runSkillEval, saveEvalRun, serializeEvalRun } from '@/lib/evals';
import { RETRIEVAL_EVAL_ID } from '@/lib/kb/retrieval-eval';
import { getRegistry } from '@/lib/registry';
import { sseResponse } from '@/lib/sse';
import { z } from 'zod';

const BodySchema = z.object({
  skillId: z.string().trim().min(1),
  caseNames: z.array(z.string()).optional(),
  /** 评测目录（待发布）版本而非线上有效目录：发布门禁要求评测版本与待发布版本一致 */
  catalog: z.boolean().optional(),
});

export const GET = handle(async () => {
  await requireAdmin();
  const runs = await prisma.evalRun.findMany({ where: { skillId: { not: RETRIEVAL_EVAL_ID } }, orderBy: { createdAt: 'desc' }, take: 50 });
  return json({ runs: runs.map(serializeEvalRun) });
});

export const POST = handle(async (req) => {
  const user = await requireAdmin();
  const input = parseWith(BodySchema, await readJson(req));
  // 开流前校验，让 404 / 422 以 JSON 返回
  const skills = await listEvalSkills();
  const skill = skills.find((s) => s.id === input.skillId);
  if (!skill) throw new ApiError(404, 'EVAL_CASES_NOT_FOUND', `Skill「${input.skillId}」不存在或尚无评测用例`);
  if (input.caseNames?.some((n) => !skill.cases.some((c) => c.name === n))) throw new ApiError(422, 'CASE_NOT_FOUND', '指定的用例不存在');

  return sseResponse({
    signal: req.signal,
    run: async (send) => {
      const result = await runSkillEval({
        skillId: input.skillId,
        caseNames: input.caseNames,
        catalog: input.catalog ? (await getRegistry()).catalog : undefined,
        signal: req.signal,
        onCase: (r, index) => send('case', { index, ...r }),
      });
      const run = await saveEvalRun(result, user.id);
      send('done', { run: serializeEvalRun(run), usage: result.usage, latencyMs: result.latencyMs });
    },
  });
});

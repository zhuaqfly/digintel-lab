// 发布记录：GET 列表；POST 从当前目录内容创建发布并执行 publish / gray（先过发布门禁）：
// skill 的 runEval → 启动服务端异步任务（评测 → 门禁 → 发布）并立即 202 返回，进度与结果见 /api/admin/marketplace/jobs；其余同步执行
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { createDraftRelease, evaluateGate, evaluateRetrievalGate, loadGateConfig, loadRetrievalGateInput, serializeRelease, transitionRelease, type EvalSummaryRow } from '@/lib/marketplace';
import { startReleaseJob } from '@/lib/marketplace-jobs';
import { getRegistry } from '@/lib/registry';
import { z } from 'zod';

const QuerySchema = z.object({ kind: z.enum(['skill', 'agent']).optional(), capabilityId: z.string().optional() });

export const GET = handle(async (req) => {
  await requireAdmin();
  const url = new URL(req.url);
  const q = parseWith(QuerySchema, { kind: url.searchParams.get('kind') ?? undefined, capabilityId: url.searchParams.get('capabilityId') ?? undefined });
  const releases = await prisma.capabilityRelease.findMany({
    where: { kind: q.kind, capabilityId: q.capabilityId || undefined },
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { releasedBy: { select: { name: true } } },
  });
  return json({ releases: releases.map(serializeRelease) });
});

const BodySchema = z.object({
  kind: z.enum(['skill', 'agent']),
  capabilityId: z.string().trim().min(1),
  /** publish：grayPercent > 0 → 灰度，否则直接全量；gray：始终灰度 */
  action: z.enum(['publish', 'gray']).default('publish'),
  grayPercent: z.number().int().min(1).max(100).optional(),
  /** skill：发布前先评测待发布的目录版本（服务端异步任务），再执行门禁 */
  runEval: z.boolean().optional(),
  caseNames: z.array(z.string()).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const POST = handle(async (req) => {
  const user = await requireAdmin();
  const input = parseWith(BodySchema, await readJson(req));
  if (input.kind === 'agent' && input.runEval) throw new ApiError(422, 'EVAL_NOT_SUPPORTED', 'Agent 无评测集，门禁以目录检查结果为准');

  const { catalog, issues } = await getRegistry();
  const meta = input.kind === 'skill' ? catalog.skills.get(input.capabilityId) : catalog.agents.get(input.capabilityId);
  if (!meta) throw new ApiError(404, 'CAPABILITY_NOT_FOUND', `${input.kind === 'skill' ? 'Skill' : 'Agent'} 不存在：${input.capabilityId}`);

  if (input.runEval) {
    const job = startReleaseJob({
      kind: input.kind,
      capabilityId: input.capabilityId,
      capabilityName: meta.name,
      version: meta.version,
      action: input.action,
      grayPercent: input.grayPercent,
      caseNames: input.caseNames,
      notes: input.notes,
      userId: user.id,
      startedByName: user.name,
      catalog,
      issues,
    });
    return json({ job }, { status: 202 });
  }

  let evalRun: EvalSummaryRow | null = null;
  if (input.kind === 'skill') {
    const latest = await prisma.evalRun.findFirst({ where: { skillId: input.capabilityId }, orderBy: { createdAt: 'desc' } });
    if (latest) evalRun = { id: latest.id, passed: latest.passed, failed: latest.failed, avgScore: latest.avgScore, skillVersion: latest.skillVersion };
  }

  const config = await loadGateConfig();
  const gate = evaluateGate({ kind: input.kind, capabilityId: input.capabilityId, version: meta.version, latestEval: evalRun, issues, config });
  if (!gate.ok) throw new ApiError(422, 'EVAL_GATE_FAILED', gate.reason ?? '发布门禁未通过');
  // 知识检索回归门禁与能力自身门禁并列：未通过时任何发布都受阻
  const retrieval = evaluateRetrievalGate(await loadRetrievalGateInput(), config);
  if (!retrieval.ok) throw new ApiError(422, 'EVAL_GATE_FAILED', retrieval.reason ?? '知识检索回归门禁未通过');

  const draft = await createDraftRelease({
    kind: input.kind,
    capabilityId: input.capabilityId,
    version: meta.version,
    snapshot: { name: meta.name, description: meta.description, body: meta.body },
    notes: input.notes,
    userId: user.id,
  });
  const { release } = await transitionRelease({ release: draft, action: input.action, grayPercent: input.grayPercent, evalRunId: evalRun?.id ?? null, userId: user.id });
  return json({ release: serializeRelease(release), evalRun }, { status: 201 });
});

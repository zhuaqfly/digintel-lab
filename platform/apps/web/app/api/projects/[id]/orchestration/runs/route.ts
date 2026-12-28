// POST /api/projects/[id]/orchestration/runs —— 发起编排（SSE 推送 plan / step_* / done / error）
// GET  同路径 —— 运行列表
import { z } from 'zod';
import { prisma } from '@digintel/db';
import { ApiError, handle, parseWith, readJson, type RouteCtx } from '@/lib/api';
import { requireProjectAccess } from '@/lib/rbac';
import { sseResponse } from '@/lib/sse';
import { markInterruptedRuns, runOrchestration, serializeRun, serializeStep } from '@/lib/orchestration';

const BodySchema = z.object({ goal: z.string().trim().min(5, '目标至少 5 个字').max(500), stageKey: z.string().min(1).optional() });

export async function POST(req: Request, ctx: RouteCtx) {
  return handle(async () => {
    const { id } = await ctx.params;
    const { user } = await requireProjectAccess(id, 'manager');
    const body = parseWith(BodySchema, await readJson(req));
    if (body.stageKey) {
      const stage = await prisma.projectStage.findFirst({ where: { projectId: id, stageKey: body.stageKey }, select: { stageKey: true } });
      if (!stage) throw new ApiError(404, 'STAGE_NOT_FOUND', `阶段 ${body.stageKey} 不存在`);
    }
    await markInterruptedRuns();
    const run = await prisma.orchestrationRun.create({ data: { projectId: id, createdById: user.id, stageKey: body.stageKey, goal: body.goal } });
    await prisma.auditLog.create({ data: { userId: user.id, projectId: id, action: 'orchestration.start', target: run.id } });
    return sseResponse({ signal: req.signal, run: (send) => runOrchestration(run.id, send) });
  })(req, ctx);
}

export async function GET(req: Request, ctx: RouteCtx) {
  return handle(async () => {
    const { id } = await ctx.params;
    await requireProjectAccess(id);
    await markInterruptedRuns();
    const runs = await prisma.orchestrationRun.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, take: 20, include: { steps: { orderBy: { position: 'asc' } } } });
    return Response.json({ runs: runs.map((r) => serializeRun(r, r.steps.map(serializeStep))) });
  })(req, ctx);
}

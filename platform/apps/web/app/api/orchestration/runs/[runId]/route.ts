// GET  /api/orchestration/runs/[runId] —— 运行详情（含步骤）
// POST /api/orchestration/runs/[runId] —— pause | resume | cancel
import { z } from 'zod';
import { prisma } from '@digintel/db';
import { ApiError, handle, parseWith, readJson, type RouteCtx } from '@/lib/api';
import { requireProjectAccess } from '@/lib/rbac';
import { abortRun, nextRunStatus, runOrchestration, serializeRun, serializeStep, type RunAction } from '@/lib/orchestration';

async function loadRun(runId: string, minRole: 'viewer' | 'manager' = 'viewer') {
  const run = await prisma.orchestrationRun.findUnique({ where: { id: runId }, select: { id: true, projectId: true } });
  if (!run) throw new ApiError(404, 'RUN_NOT_FOUND', '编排运行不存在');
  const access = await requireProjectAccess(run.projectId, minRole);
  return { run, access };
}

export async function GET(req: Request, ctx: RouteCtx) {
  return handle(async () => {
    const { runId } = await ctx.params;
    await loadRun(runId);
    const run = await prisma.orchestrationRun.findUnique({ where: { id: runId }, include: { steps: { orderBy: { position: 'asc' } } } });
    if (!run) throw new ApiError(404, 'RUN_NOT_FOUND', '编排运行不存在');
    return Response.json({ run: serializeRun(run, run.steps.map(serializeStep)) });
  })(req, ctx);
}

const ActionSchema = z.object({ action: z.enum(['pause', 'resume', 'cancel']) });

export async function POST(req: Request, ctx: RouteCtx) {
  return handle(async () => {
    const { runId } = await ctx.params;
    const { access } = await loadRun(runId, 'manager');
    const { action } = parseWith(ActionSchema, await readJson(req));
    const run = await prisma.orchestrationRun.findUnique({ where: { id: runId } });
    if (!run) throw new ApiError(404, 'RUN_NOT_FOUND', '编排运行不存在');
    const status = nextRunStatus(run.status, action as RunAction);
    if (action === 'cancel') abortRun(runId);
    const updated = await prisma.orchestrationRun.update({ where: { id: runId }, data: { status, finishedAt: action === 'cancel' ? new Date() : undefined } });
    await prisma.auditLog.create({ data: { userId: access.user.id, projectId: run.projectId, action: `orchestration.${action}`, target: runId } });
    // 恢复：后台继续执行（客户端轮询详情获取进度）
    if (action === 'resume') void runOrchestration(runId);
    return Response.json({ run: serializeRun(updated) });
  })(req, ctx);
}

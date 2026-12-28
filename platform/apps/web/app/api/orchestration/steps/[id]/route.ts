// PATCH /api/orchestration/steps/[id] { output } —— 暂停时人工接管：编辑步骤输出（标记 takeover，步骤视为完成）
import { z } from 'zod';
import { prisma } from '@digintel/db';
import { ApiError, handle, parseWith, readJson, toJson, type RouteCtx } from '@/lib/api';
import { requireProjectAccess } from '@/lib/rbac';
import { serializeStep } from '@/lib/orchestration';

const BodySchema = z.object({ output: z.string().trim().min(1, '输出不能为空').max(20000) });

export async function PATCH(req: Request, ctx: RouteCtx) {
  return handle(async () => {
    const { id } = await ctx.params;
    const step = await prisma.orchestrationStep.findUnique({ where: { id }, include: { run: { select: { id: true, projectId: true, status: true } } } });
    if (!step) throw new ApiError(404, 'STEP_NOT_FOUND', '步骤不存在');
    const { user } = await requireProjectAccess(step.run.projectId, 'consultant');
    if (step.run.status !== 'paused') throw new ApiError(409, 'RUN_NOT_PAUSED', '仅暂停中的运行可以编辑步骤输出');
    const { output } = parseWith(BodySchema, await readJson(req));
    const updated = await prisma.orchestrationStep.update({
      where: { id },
      data: { output, status: 'done', reflection: toJson({ takeover: true, issues: [], by: user.id, at: new Date().toISOString() }), finishedAt: new Date() },
    });
    await prisma.auditLog.create({ data: { userId: user.id, projectId: step.run.projectId, action: 'orchestration.takeover', target: id } });
    return Response.json({ step: serializeStep(updated) });
  })(req, ctx);
}

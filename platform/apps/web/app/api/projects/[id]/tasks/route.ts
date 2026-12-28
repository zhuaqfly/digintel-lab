import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { serializeTask } from '@/lib/dto';
import { requireProjectAccess } from '@/lib/rbac';
import { z } from 'zod';

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  await requireProjectAccess(id);
  const tasks = await prisma.task.findMany({ where: { projectId: id }, include: { assignee: { select: { name: true } } }, orderBy: [{ status: 'asc' }, { createdAt: 'asc' }] });
  return json({ tasks: tasks.map(serializeTask) });
});

const CreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  stageKey: z.string().optional(),
  assigneeId: z.string().optional(),
  dueAt: z.string().datetime().optional(),
});

export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  await requireProjectAccess(id, 'consultant');
  const input = parseWith(CreateSchema, await readJson(req));
  const data: Parameters<typeof prisma.task.create>[0]['data'] = {
    projectId: id,
    title: input.title,
    assigneeId: input.assigneeId ?? null,
    dueAt: input.dueAt ? new Date(input.dueAt) : null,
  };
  if (input.stageKey) {
    const stage = await prisma.projectStage.findUnique({ where: { projectId_stageKey: { projectId: id, stageKey: input.stageKey } } });
    if (!stage) throw new ApiError(404, 'STAGE_NOT_FOUND', '阶段不存在');
    data.stageId = stage.id;
  }
  const task = await prisma.task.create({ data });
  return json({ task: serializeTask(task) }, { status: 201 });
});

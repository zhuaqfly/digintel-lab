import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { serializeTask } from '@/lib/dto';
import { requireProjectAccess } from '@/lib/rbac';
import { z } from 'zod';

const PatchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  status: z.enum(['todo', 'doing', 'done']).optional(),
  assigneeId: z.string().nullable().optional(),
  dueAt: z.string().datetime().nullable().optional(),
  artifactId: z.string().nullable().optional(),
});

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  await requireProjectAccess(id);
  const task = await prisma.task.findUnique({ where: { id } });
  if (!task) throw new ApiError(404, 'TASK_NOT_FOUND', '任务不存在');
  return json({ task: serializeTask(task) });
});

export const PATCH = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const task = await prisma.task.findUnique({ where: { id } });
  if (!task) throw new ApiError(404, 'TASK_NOT_FOUND', '任务不存在');
  const { user, can } = await requireProjectAccess(task.projectId, 'consultant');
  // 普通顾问只能修改分配给自己的任务；manager 以上不受限
  if (!can('manager') && task.assigneeId && task.assigneeId !== user.id) {
    throw new ApiError(403, 'FORBIDDEN', '只能修改分配给自己的任务');
  }
  const patch = parseWith(PatchSchema, await readJson(req));
  const updated = await prisma.task.update({
    where: { id },
    data: {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.assigneeId !== undefined ? { assigneeId: patch.assigneeId } : {}),
      ...(patch.dueAt !== undefined ? { dueAt: patch.dueAt ? new Date(patch.dueAt) : null } : {}),
      ...(patch.artifactId !== undefined ? { artifactId: patch.artifactId } : {}),
    },
  });
  return json({ task: serializeTask(updated) });
});

export const DELETE = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const task = await prisma.task.findUnique({ where: { id } });
  if (!task) throw new ApiError(404, 'TASK_NOT_FOUND', '任务不存在');
  await requireProjectAccess(task.projectId, 'manager');
  await prisma.task.delete({ where: { id } });
  return json({ ok: true });
});

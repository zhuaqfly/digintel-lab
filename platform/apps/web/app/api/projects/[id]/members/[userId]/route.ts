import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { assertKeepOwner, memberUserSelect } from '@/lib/members';
import { requireProjectAccess } from '@/lib/rbac';
import { z } from 'zod';

const memberWhere = (id: string, userId: string) => ({ projectId_userId: { projectId: id, userId } });

/** 调整成员角色；涉及负责人 / 项目经理的调整仅负责人可操作，且不能降级最后一名负责人 */
const PatchSchema = z.object({ role: z.enum(['owner', 'manager', 'consultant', 'viewer', 'client']) });

export const PATCH = handle(async (req, ctx) => {
  const { id, userId } = await ctx.params;
  const { can } = await requireProjectAccess(id, 'manager');
  const target = await prisma.projectMember.findUnique({ where: memberWhere(id, userId) });
  if (!target) throw new ApiError(404, 'MEMBER_NOT_FOUND', '成员不存在');
  const { role } = parseWith(PatchSchema, await readJson(req));
  const privileged = target.role === 'owner' || target.role === 'manager' || role === 'owner' || role === 'manager';
  if (privileged && !can('owner')) throw new ApiError(403, 'FORBIDDEN', '只有项目负责人可以调整负责人或项目经理');
  if (target.role === 'owner' && role !== 'owner') await assertKeepOwner(id, userId);
  const member = await prisma.projectMember.update({ where: memberWhere(id, userId), data: { role }, include: { user: memberUserSelect } });
  return json({ member: { userId: member.user.id, name: member.user.name, email: member.user.email, role: member.role } });
});

/** 移除成员（owner 专属；不可移除自己，也不可移除最后一名负责人） */
export const DELETE = handle(async (_req, ctx) => {
  const { id, userId } = await ctx.params;
  const { user } = await requireProjectAccess(id, 'owner');
  if (userId === user.id) throw new ApiError(422, 'MEMBER_SELF', '不能移除自己，请先把其他成员设为负责人');
  const target = await prisma.projectMember.findUnique({ where: memberWhere(id, userId) });
  if (!target) throw new ApiError(404, 'MEMBER_NOT_FOUND', '成员不存在');
  if (target.role === 'owner') await assertKeepOwner(id, userId);
  await prisma.projectMember.delete({ where: memberWhere(id, userId) });
  return json({ ok: true });
});

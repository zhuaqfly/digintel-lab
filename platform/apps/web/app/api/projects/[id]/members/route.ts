import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { assertKeepOwner, loadMemberStats, memberUserSelect, serializeMembers } from '@/lib/members';
import { requireProjectAccess } from '@/lib/rbac';
import { isTenantMatch } from '@/lib/tenants';
import { z } from 'zod';

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  await requireProjectAccess(id);
  const [members, stats] = await Promise.all([
    prisma.projectMember.findMany({ where: { projectId: id }, include: { user: memberUserSelect }, orderBy: { createdAt: 'asc' } }),
    loadMemberStats(id),
  ]);
  return json({ members: serializeMembers(members, stats) });
});

/** 按用户 id 或邮箱添加 / 调整成员；指定负责人与项目经理仅负责人可操作 */
const AddSchema = z
  .object({ userId: z.string().min(1).optional(), email: z.string().email().optional(), role: z.enum(['owner', 'manager', 'consultant', 'viewer', 'client']) })
  .refine((v) => !!v.userId || !!v.email, { message: '请选择要添加的用户' });

export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const { project, user: actor, can } = await requireProjectAccess(id, 'manager');
  const input = parseWith(AddSchema, await readJson(req));
  if ((input.role === 'owner' || input.role === 'manager') && !can('owner')) throw new ApiError(403, 'FORBIDDEN', '只有项目负责人可以指定负责人或项目经理');
  const target = input.userId
    ? await prisma.user.findUnique({ where: { id: input.userId } })
    : await prisma.user.findUnique({ where: { email: input.email!.toLowerCase() } });
  if (!target) throw new ApiError(404, 'USER_NOT_FOUND', '用户不存在，请先由管理员创建账号');
  if (target.disabled) throw new ApiError(422, 'USER_DISABLED', '该账号已停用');
  // 只能把本租户的用户加入项目（管理员不受限）
  if (!actor.isAdmin && !isTenantMatch({ tenantId: target.tenantId, isAdmin: false }, project.tenantId)) throw new ApiError(422, 'USER_TENANT_MISMATCH', '只能添加本租户的用户');
  const existing = await prisma.projectMember.findUnique({ where: { projectId_userId: { projectId: id, userId: target.id } } });
  if (existing?.role === 'owner' && input.role !== 'owner') await assertKeepOwner(id, target.id);
  const member = await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId: id, userId: target.id } },
    create: { projectId: id, userId: target.id, role: input.role },
    update: { role: input.role },
    include: { user: memberUserSelect },
  });
  return json({ member: serializeMembers([member], new Map())[0] }, { status: 201 });
});

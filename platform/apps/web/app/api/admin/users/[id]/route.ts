// 用户管理（仅管理员）：改名 / 重置密码 / 停用 / 分配租户 / 设管理员
import { hash } from 'bcryptjs';
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { z } from 'zod';

const PatchSchema = z.object({
  name: z.string().trim().min(1).max(50).optional(),
  password: z.string().min(6).max(100).optional(),
  disabled: z.boolean().optional(),
  /** 传 null 解除租户归属 */
  tenantId: z.string().min(1).nullable().optional(),
  isAdmin: z.boolean().optional(),
});

export const PATCH = handle(async (req, ctx) => {
  const admin = await requireAdmin();
  const { id } = await ctx.params;
  const input = parseWith(PatchSchema, await readJson(req));
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) throw new ApiError(404, 'USER_NOT_FOUND', '用户不存在');
  if (input.tenantId) {
    const tenant = await prisma.tenant.findUnique({ where: { id: input.tenantId } });
    if (!tenant) throw new ApiError(404, 'TENANT_NOT_FOUND', '租户不存在');
  }
  // 不允许对自己降权或停用，避免锁死
  if (input.isAdmin === false && user.id === admin.id) throw new ApiError(422, 'SELF_DEMOTE', '不能撤销自己的管理员身份');
  if (input.disabled === true && user.id === admin.id) throw new ApiError(422, 'SELF_DISABLE', '不能停用自己的账号');

  const data: { name?: string; passwordHash?: string; disabled?: boolean; tenantId?: string | null; isAdmin?: boolean } = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.password) data.passwordHash = await hash(input.password, 10);
  if (input.disabled !== undefined) data.disabled = input.disabled;
  if (input.tenantId !== undefined) data.tenantId = input.tenantId;
  if (input.isAdmin !== undefined) data.isAdmin = input.isAdmin;

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.user.update({ where: { id }, data });
    const actions = [
      ...(input.name !== undefined ? [{ action: 'user.update', detail: { name: input.name } }] : []),
      ...(input.password ? [{ action: 'user.reset_password', detail: {} }] : []),
      ...(input.disabled !== undefined ? [{ action: 'user.update', detail: { disabled: input.disabled } }] : []),
      ...(input.tenantId !== undefined ? [{ action: 'user.update', detail: { tenantId: input.tenantId } }] : []),
      ...(input.isAdmin !== undefined ? [{ action: 'user.update', detail: { isAdmin: input.isAdmin } }] : []),
    ];
    for (const a of actions) await tx.auditLog.create({ data: { userId: admin.id, action: a.action, target: `user:${id}`, detail: toJson(a.detail) } });
    return u;
  });
  return json({ user: { id: updated.id, email: updated.email, name: updated.name, tenantId: updated.tenantId, isAdmin: updated.isAdmin, disabled: updated.disabled } });
});

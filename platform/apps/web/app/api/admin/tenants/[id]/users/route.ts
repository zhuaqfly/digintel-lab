// 在租户下创建用户（仅管理员）；邮箱唯一
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';

const CreateSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(6).max(100),
  name: z.string().trim().min(1).max(50),
  isAdmin: z.boolean().optional(),
});

export const POST = handle(async (req, ctx) => {
  const admin = await requireAdmin();
  const { id } = await ctx.params;
  const input = parseWith(CreateSchema, await readJson(req));
  const tenant = await prisma.tenant.findUnique({ where: { id } });
  if (!tenant) throw new ApiError(404, 'TENANT_NOT_FOUND', '租户不存在');
  const exists = await prisma.user.findUnique({ where: { email: input.email } });
  if (exists) throw new ApiError(409, 'EMAIL_EXISTS', '该邮箱已注册');

  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({ data: { email: input.email, passwordHash: await bcrypt.hash(input.password, 10), name: input.name, tenantId: id, isAdmin: input.isAdmin ?? false } });
    await tx.auditLog.create({ data: { userId: admin.id, action: 'tenant.create_user', target: `user:${u.id}`, detail: toJson({ tenantId: id, email: u.email, isAdmin: u.isAdmin }) } });
    return u;
  });
  return json({ user: { id: user.id, email: user.email, name: user.name, tenantId: user.tenantId, isAdmin: user.isAdmin } }, { status: 201 });
});

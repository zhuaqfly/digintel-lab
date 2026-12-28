// 租户详情（仅管理员）：改名 / 停用 / 启用；写审计日志
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { z } from 'zod';

const PatchSchema = z.object({
  name: z.string().trim().min(1).max(50).optional(),
  /** active | suspended：suspended 的租户用户登录后接口统一 403 TENANT_SUSPENDED */
  status: z.enum(['active', 'suspended']).optional(),
});

export const PATCH = handle(async (req, ctx) => {
  const user = await requireAdmin();
  const { id } = await ctx.params;
  const input = parseWith(PatchSchema, await readJson(req));
  const tenant = await prisma.tenant.findUnique({ where: { id } });
  if (!tenant) throw new ApiError(404, 'TENANT_NOT_FOUND', '租户不存在');

  const updated = await prisma.$transaction(async (tx) => {
    const t = await tx.tenant.update({ where: { id }, data: { name: input.name, status: input.status } });
    await tx.auditLog.create({ data: { userId: user.id, action: 'tenant.update', target: `tenant:${id}`, detail: toJson({ name: input.name, status: input.status }) } });
    return t;
  });
  return json({ tenant: updated });
});

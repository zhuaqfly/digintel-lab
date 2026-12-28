// 用户管理（仅管理员）：列表 / 新建
import bcrypt from 'bcryptjs';
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { z } from 'zod';

const ListSchema = z.object({
  tenantId: z.string().min(1).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const CreateSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(6).max(100),
  name: z.string().trim().min(1).max(50),
  tenantId: z.string().min(1).optional(),
  isAdmin: z.boolean().optional(),
});

function serializeUser(u: { id: string; email: string; name: string; isAdmin: boolean; disabled: boolean; tenantId: string | null; lastLoginAt: Date | null; createdAt: Date; tenant: { name: string } | null }) {
  return { id: u.id, email: u.email, name: u.name, isAdmin: u.isAdmin, disabled: u.disabled, tenantId: u.tenantId, tenantName: u.tenant?.name ?? null, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt };
}

export const GET = handle(async (req) => {
  await requireAdmin();
  const url = new URL(req.url);
  const q = parseWith(ListSchema, Object.fromEntries(url.searchParams));
  const where = {
    ...(q.tenantId ? { tenantId: q.tenantId } : {}),
    ...(q.q ? { OR: [{ email: { contains: q.q, mode: 'insensitive' as const } }, { name: { contains: q.q, mode: 'insensitive' as const } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.user.findMany({ where, include: { tenant: { select: { name: true } } }, orderBy: [{ isAdmin: 'desc' }, { createdAt: 'asc' }], take: q.limit, skip: q.offset }),
    prisma.user.count({ where }),
  ]);
  return json({ users: rows.map(serializeUser), total });
});

export const POST = handle(async (req) => {
  const admin = await requireAdmin();
  const input = parseWith(CreateSchema, await readJson(req));
  if (input.tenantId) {
    const tenant = await prisma.tenant.findUnique({ where: { id: input.tenantId } });
    if (!tenant) throw new ApiError(404, 'TENANT_NOT_FOUND', '租户不存在');
  }
  const exists = await prisma.user.findUnique({ where: { email: input.email } });
  if (exists) throw new ApiError(409, 'EMAIL_EXISTS', '该邮箱已注册');

  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({ data: { email: input.email, passwordHash: await bcrypt.hash(input.password, 10), name: input.name, tenantId: input.tenantId ?? null, isAdmin: input.isAdmin ?? false } });
    await tx.auditLog.create({ data: { userId: admin.id, action: 'user.create', target: `user:${u.id}`, detail: toJson({ email: u.email, tenantId: u.tenantId, isAdmin: u.isAdmin }) } });
    return u;
  });
  return json({ user: { id: user.id, email: user.email, name: user.name, tenantId: user.tenantId, isAdmin: user.isAdmin } }, { status: 201 });
});

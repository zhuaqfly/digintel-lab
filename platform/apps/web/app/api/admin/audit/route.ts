// 审计日志（仅管理员）：按动作前缀 / 用户筛选，分页
import { z } from 'zod';
import { prisma } from '@digintel/db';
import { handle, json, parseWith } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';

const ListSchema = z.object({
  action: z.string().trim().max(100).optional(),
  userId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const GET = handle(async (req) => {
  await requireAdmin();
  const url = new URL(req.url);
  const q = parseWith(ListSchema, Object.fromEntries(url.searchParams));
  const where = {
    ...(q.action ? { action: { startsWith: q.action } } : {}),
    ...(q.userId ? { userId: q.userId } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({ where, include: { user: { select: { name: true, email: true } } }, orderBy: { createdAt: 'desc' }, take: q.limit, skip: q.offset }),
    prisma.auditLog.count({ where }),
  ]);
  return json({
    items: rows.map((r) => ({ id: r.id, userId: r.userId, userName: r.user?.name ?? null, userEmail: r.user?.email ?? null, action: r.action, target: r.target, detail: r.detail, createdAt: r.createdAt })),
    total,
  });
});

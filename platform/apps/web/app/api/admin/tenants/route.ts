// 租户管理（仅管理员）：列表（含用户数 / 项目数 / 用户）与新建
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

// Next 要求 route 文件仅导出处理器与路由配置，序列化函数不导出
function serializeTenant(t: { id: string; name: string; status: string; createdAt: Date; updatedAt: Date; _count: { users: number; projects: number }; users: { id: string; email: string; name: string; isAdmin: boolean }[] }) {
  return { id: t.id, name: t.name, status: t.status, userCount: t._count.users, projectCount: t._count.projects, users: t.users, createdAt: t.createdAt, updatedAt: t.updatedAt };
}

export const GET = handle(async () => {
  await requireAdmin();
  const tenants = await prisma.tenant.findMany({
    orderBy: { createdAt: 'asc' },
    include: {
      _count: { select: { users: true, projects: true } },
      users: { select: { id: true, email: true, name: true, isAdmin: true }, orderBy: { createdAt: 'asc' } },
    },
  });
  return json({ tenants: tenants.map(serializeTenant) });
});

const CreateSchema = z.object({ name: z.string().trim().min(1).max(50) });

export const POST = handle(async (req) => {
  await requireAdmin();
  const input = parseWith(CreateSchema, await readJson(req));
  const exists = await prisma.tenant.findFirst({ where: { name: input.name } });
  if (exists) throw new ApiError(409, 'TENANT_EXISTS', `租户「${input.name}」已存在`);
  const tenant = await prisma.tenant.create({ data: { name: input.name } });
  return json({ tenant }, { status: 201 });
});

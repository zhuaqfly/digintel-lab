import { prisma } from '@digintel/db';
import { handle, json } from '@/lib/api';
import { requireProjectAccess } from '@/lib/rbac';

/** 可加入项目的候选用户：同租户、未停用、尚未是成员；按姓名 / 邮箱匹配，最多 10 条 */
export const GET = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const { project } = await requireProjectAccess(id, 'manager');
  const q = (new URL(req.url).searchParams.get('q') ?? '').trim();
  if (!q) return json({ candidates: [] });
  const memberIds = (await prisma.projectMember.findMany({ where: { projectId: id }, select: { userId: true } })).map((m) => m.userId);
  const candidates = await prisma.user.findMany({
    where: { disabled: false, tenantId: project.tenantId, id: { notIn: memberIds }, OR: [{ name: { contains: q } }, { email: { contains: q, mode: 'insensitive' } }] },
    select: { id: true, name: true, email: true },
    orderBy: { name: 'asc' },
    take: 10,
  });
  return json({ candidates });
});

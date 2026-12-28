// 知识条目列表：GET /api/projects/[id]/knowledge/items（全局 + 本项目）
import { prisma } from '@digintel/db';
import { handle, json } from '@/lib/api';
import { requireProjectAccess } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  await requireProjectAccess(id, 'viewer');
  const items = await prisma.knowledgeItem.findMany({
    where: { OR: [{ projectId: null }, { projectId: id }] },
    orderBy: [{ projectId: 'desc' }, { createdAt: 'desc' }],
    select: { id: true, kind: true, title: true, source: true, domainId: true, tags: true, createdAt: true, _count: { select: { chunks: true } } },
  });
  return json({ items });
});

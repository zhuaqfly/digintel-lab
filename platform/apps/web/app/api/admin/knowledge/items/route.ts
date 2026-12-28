// 知识条目总览（仅管理员）：按关键词（标题 / 来源 / 标签）与类型筛选，分页；附各类型条数与主题域名称
import { Prisma, prisma } from '@digintel/db';
import { z } from 'zod';
import { handle, json, parseWith } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { getRegistry } from '@/lib/registry';

export const dynamic = 'force-dynamic';

export const KNOWLEDGE_KINDS = ['methodology', 'case', 'benchmark', 'industry', 'document'] as const;

const ListSchema = z.object({
  q: z.string().trim().max(200).optional(),
  kind: z.enum(KNOWLEDGE_KINDS).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const GET = handle(async (req) => {
  await requireAdmin();
  const q = parseWith(ListSchema, Object.fromEntries(new URL(req.url).searchParams));
  const where: Prisma.KnowledgeItemWhereInput = {
    ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { source: { contains: q.q, mode: 'insensitive' } }, { tags: { has: q.q } }] } : {}),
    ...(q.kind ? { kind: q.kind } : {}),
  };
  const [{ registry }, rows, total, counts] = await Promise.all([
    getRegistry(),
    prisma.knowledgeItem.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: q.limit,
      skip: q.offset,
      select: { id: true, kind: true, title: true, source: true, domainId: true, tags: true, createdAt: true, projectId: true, project: { select: { name: true } }, _count: { select: { chunks: true } } },
    }),
    prisma.knowledgeItem.count({ where }),
    prisma.knowledgeItem.groupBy({ by: ['kind'], _count: { _all: true } }),
  ]);
  return json({
    items: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      source: r.source,
      domainId: r.domainId,
      domainName: r.domainId ? (registry.domains.get(r.domainId)?.name ?? r.domainId) : null,
      tags: r.tags,
      chunks: r._count.chunks,
      projectId: r.projectId,
      projectName: r.project?.name ?? null,
      createdAt: r.createdAt,
    })),
    total,
    counts: Object.fromEntries(counts.map((c) => [c.kind, c._count._all])),
  });
});

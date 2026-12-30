// 知识条目总览（仅管理员）：GET 按关键词（标题 / 来源 / 标签）与类型筛选，分页，附各类型条数、主题域名称、可选主题域与项目列表（新建手动条目用）；
// POST 新建手动知识条目（source = manual:<uuid>，不参与失效清理；JSON 直填正文或 multipart 上传 md / txt / docx / pdf 解析为正文），
// 可选所属项目（有值 = 项目私有，仅该项目检索命中）；全局条目新建后自动重跑检索回归；记审计日志 knowledge.create_item
import { Prisma, prisma } from '@digintel/db';
import { z } from 'zod';
import { ApiError, handle, json, parseWith, toJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { readManualItemInput, saveManualKnowledgeItem } from '@/lib/kb/indexer';
import { rerunRetrievalEval } from '@/lib/evals';
import { compareDomains } from '@/lib/journey';
import { getRegistry } from '@/lib/registry';

export const dynamic = 'force-dynamic';

const KINDS = ['methodology', 'case', 'benchmark', 'industry', 'document'] as const;

const ListSchema = z.object({
  q: z.string().trim().max(200).optional(),
  kind: z.enum(KINDS).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

/** 主题域须为注册表中的域（留空 / null = 不归属任何域） */
async function assertDomainAllowed(domainId: string | null | undefined) {
  if (!domainId) return;
  const { registry } = await getRegistry();
  if (!registry.domains.has(domainId)) throw new ApiError(422, 'DOMAIN_NOT_FOUND', `未知的主题域：${domainId}`);
}

export const GET = handle(async (req) => {
  await requireAdmin();
  const q = parseWith(ListSchema, Object.fromEntries(new URL(req.url).searchParams));
  const where: Prisma.KnowledgeItemWhereInput = {
    ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { source: { contains: q.q, mode: 'insensitive' } }, { tags: { has: q.q } }] } : {}),
    ...(q.kind ? { kind: q.kind } : {}),
  };
  const [{ registry }, rows, total, counts, projects] = await Promise.all([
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
    prisma.project.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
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
    domains: [...registry.domains.values()].sort((a, b) => compareDomains({ name: a.name, sortOrder: a.sort_order }, { name: b.name, sortOrder: b.sort_order })).map((d) => ({ id: d.id, name: d.name })),
    projects,
  });
});

export const POST = handle(async (req) => {
  const admin = await requireAdmin();
  const { input, redactCount } = await readManualItemInput(req);
  await assertDomainAllowed(input.domainId);
  const item = await saveManualKnowledgeItem(input, { userId: admin.id });
  const chunks = await prisma.knowledgeChunk.count({ where: { itemId: item.id } });
  // 全局手动条目参与全局检索：新建后自动重跑检索回归（失败时 status = error 并带原因，门禁保持阻断）；项目私有条目不在回归范围内，跳过
  const retrievalEval = item.projectId ? null : await rerunRetrievalEval();
  await prisma.auditLog.create({ data: { userId: admin.id, action: 'knowledge.create_item', target: item.id, detail: toJson({ source: item.source, kind: item.kind, title: item.title, projectId: item.projectId, chunks, redactCount, retrievalEval }) } });
  return json({ ok: true, id: item.id, title: item.title, chunks, redactCount, retrievalEval }, { status: 201 });
});

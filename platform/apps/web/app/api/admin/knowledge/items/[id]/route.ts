// 知识条目详情（仅管理员）：GET 条目元信息 + 正文 + 分块列表，供总览页展开预览；
// PUT / DELETE 仅限手动条目（source = manual:<uuid>，其它来源 422），正文未变时只更新元信息；变更后自动重跑检索回归；记审计日志 knowledge.update_item / knowledge.delete_item
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { prisma } from '@digintel/db';
import { rerunRetrievalEval } from '@/lib/evals';
import { deleteManualKnowledgeItem, ManualItemSchema, saveManualKnowledgeItem } from '@/lib/kb/indexer';
import { getRegistry } from '@/lib/registry';

export const dynamic = 'force-dynamic';

export const GET = handle(async (_req, ctx) => {
  await requireAdmin();
  const { id } = await ctx.params;
  const item = await prisma.knowledgeItem.findUnique({
    where: { id },
    select: {
      id: true,
      kind: true,
      title: true,
      source: true,
      domainId: true,
      tags: true,
      content: true,
      contentHash: true,
      createdAt: true,
      projectId: true,
      project: { select: { name: true } },
      chunks: { orderBy: { seq: 'asc' }, select: { id: true, seq: true, text: true } },
    },
  });
  if (!item) throw new ApiError(404, 'KNOWLEDGE_ITEM_NOT_FOUND', '知识条目不存在或已删除');
  const { registry } = await getRegistry();
  return json({
    item: {
      id: item.id,
      kind: item.kind,
      title: item.title,
      source: item.source,
      domainId: item.domainId,
      domainName: item.domainId ? (registry.domains.get(item.domainId)?.name ?? item.domainId) : null,
      tags: item.tags,
      chunks: item.chunks.length,
      projectId: item.projectId,
      projectName: item.project?.name ?? null,
      createdAt: item.createdAt,
      contentLength: item.content.length,
      contentHash: item.contentHash,
    },
    content: item.content,
    chunks: item.chunks,
  });
});

export const PUT = handle(async (req, ctx) => {
  const admin = await requireAdmin();
  const { id } = await ctx.params;
  const body = parseWith(ManualItemSchema, await readJson(req));
  if (body.domainId) {
    const { registry } = await getRegistry();
    if (!registry.domains.has(body.domainId)) throw new ApiError(422, 'DOMAIN_NOT_FOUND', `未知的主题域：${body.domainId}`);
  }
  const item = await saveManualKnowledgeItem(body, { id, userId: admin.id });
  const chunks = await prisma.knowledgeChunk.count({ where: { itemId: item.id } });
  // 手动条目为全局知识，编辑后自动重跑检索回归（标题参与打分、正文可能进入命中）
  const retrievalEval = await rerunRetrievalEval();
  await prisma.auditLog.create({ data: { userId: admin.id, action: 'knowledge.update_item', target: item.id, detail: toJson({ source: item.source, kind: item.kind, title: item.title, chunks, retrievalEval }) } });
  return json({ ok: true, id: item.id, title: item.title, chunks, retrievalEval });
});

export const DELETE = handle(async (_req, ctx) => {
  const admin = await requireAdmin();
  const { id } = await ctx.params;
  const removed = await deleteManualKnowledgeItem(id);
  // 被删条目若曾命中会阻断门禁：删除后自动重跑
  const retrievalEval = await rerunRetrievalEval();
  await prisma.auditLog.create({ data: { userId: admin.id, action: 'knowledge.delete_item', target: id, detail: toJson({ ...removed, retrievalEval }) } });
  return json({ ok: true, retrievalEval });
});

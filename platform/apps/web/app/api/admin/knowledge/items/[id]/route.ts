// 知识条目详情（仅管理员）：GET 条目元信息 + 正文 + 分块列表，供总览页展开预览；
// PUT / DELETE 仅限手动条目（source = manual:<uuid>，其它来源 422），正文未变时只更新元信息；PUT 入参同新建（JSON 直填正文或 multipart 上传文件解析）；
// 全局条目变更后自动重跑检索回归（项目私有条目跳过）；记审计日志 knowledge.update_item / knowledge.delete_item
import { ApiError, handle, json, toJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { prisma } from '@digintel/db';
import { rerunRetrievalEval } from '@/lib/evals';
import { deleteManualKnowledgeItem, readManualItemInput, saveManualKnowledgeItem } from '@/lib/kb/indexer';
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
  const { input, redactCount } = await readManualItemInput(req);
  if (input.domainId) {
    const { registry } = await getRegistry();
    if (!registry.domains.has(input.domainId)) throw new ApiError(422, 'DOMAIN_NOT_FOUND', `未知的主题域：${input.domainId}`);
  }
  const item = await saveManualKnowledgeItem(input, { id, userId: admin.id });
  const chunks = await prisma.knowledgeChunk.count({ where: { itemId: item.id } });
  // 全局手动条目参与全局检索：编辑后自动重跑检索回归（标题参与打分、正文可能进入命中）；项目私有条目不在回归范围内，跳过
  const retrievalEval = item.projectId ? null : await rerunRetrievalEval();
  await prisma.auditLog.create({ data: { userId: admin.id, action: 'knowledge.update_item', target: item.id, detail: toJson({ source: item.source, kind: item.kind, title: item.title, projectId: item.projectId, chunks, redactCount, retrievalEval }) } });
  return json({ ok: true, id: item.id, title: item.title, chunks, redactCount, retrievalEval });
});

export const DELETE = handle(async (_req, ctx) => {
  const admin = await requireAdmin();
  const { id } = await ctx.params;
  const removed = await deleteManualKnowledgeItem(id);
  // 被删的全局条目若曾命中会阻断门禁：删除后自动重跑；项目私有条目不在回归范围内，跳过
  const retrievalEval = removed.projectId ? null : await rerunRetrievalEval();
  await prisma.auditLog.create({ data: { userId: admin.id, action: 'knowledge.delete_item', target: id, detail: toJson({ ...removed, retrievalEval }) } });
  return json({ ok: true, retrievalEval });
});

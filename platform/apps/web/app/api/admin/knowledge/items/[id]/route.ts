// 知识条目详情（仅管理员）：条目元信息 + 正文 + 分块列表，供总览页展开预览
import { ApiError, handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { prisma } from '@digintel/db';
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

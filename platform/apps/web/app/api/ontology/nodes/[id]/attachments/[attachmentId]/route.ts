// 单个节点附件：GET 下载 / DELETE 删除（同时删除服务器文件）
import { createReadStream } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { Prisma, prisma } from '@digintel/db';
import type { AttachmentMeta } from '@digintel/core';
import { ApiError, handle, json } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { resolveUploadPath } from '@/lib/uploads';

export const GET = handle(async (_req, ctx) => {
  await requireUser();
  const { id, attachmentId } = await ctx.params;
  const meta = await findAttachment(id, attachmentId);
  const stream = createReadStream(resolveUploadPath(meta.path));
  return new Response(stream as unknown as BodyInit, {
    headers: {
      'Content-Type': meta.mime || 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
      'Content-Length': String(meta.size),
    },
  });
});

export const DELETE = handle(async (_req, ctx) => {
  await requireUser();
  const { id, attachmentId } = await ctx.params;
  const meta = await findAttachment(id, attachmentId);
  const node = await prisma.ontologyNode.findUnique({ where: { id }, select: { attachments: true } });
  const rest = ((node?.attachments ?? []) as unknown as AttachmentMeta[]).filter((a) => a.id !== attachmentId);
  await prisma.ontologyNode.update({ where: { id }, data: { attachments: rest.length ? (rest as unknown as Prisma.InputJsonValue) : Prisma.DbNull } });
  await unlink(resolveUploadPath(meta.path)).catch(() => undefined);
  return json({ attachments: rest });
});

async function findAttachment(nodeId: string, attachmentId: string): Promise<AttachmentMeta> {
  const node = await prisma.ontologyNode.findUnique({ where: { id: nodeId }, select: { attachments: true } });
  const meta = ((node?.attachments ?? []) as unknown as AttachmentMeta[]).find((a) => a.id === attachmentId);
  if (!node) throw new ApiError(404, 'NOT_FOUND', '节点不存在');
  if (!meta) throw new ApiError(404, 'ATTACHMENT_NOT_FOUND', '附件不存在');
  return meta;
}

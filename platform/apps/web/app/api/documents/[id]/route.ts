import { createReadStream } from 'node:fs';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { prisma } from '@digintel/db';
import { ApiError, handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { requireProjectAccess } from '@/lib/rbac';
import { uploadsRoot } from '@/lib/uploads';

function findDoc(id: string) {
  return prisma.document.findUnique({ where: { id } });
}

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const doc = await findDoc(id);
  if (!doc) throw new ApiError(404, 'DOCUMENT_NOT_FOUND', '资料不存在');
  // 知识库已脱敏的资料，原文含敏感信息，仅管理员可下载
  const user = doc.redactCount > 0 ? await requireAdmin() : (await requireProjectAccess(doc.projectId)).user;
  await prisma.auditLog.create({ data: { userId: user.id, projectId: doc.projectId, action: 'document.download', target: `document:${doc.id}`, detail: { name: doc.name, redactCount: doc.redactCount } } });

  // 仅允许读取上传目录内的文件，防止 storagePath 被篡改后任意读取
  const root = path.resolve(uploadsRoot());
  const file = path.resolve(doc.storagePath);
  if (!file.startsWith(root + path.sep)) throw new ApiError(403, 'FORBIDDEN_PATH', '非法的文件路径');

  const stream = createReadStream(file);
  return new Response(stream as unknown as BodyInit, {
    headers: {
      'Content-Type': doc.mime || 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
      'Content-Length': String(doc.size),
    },
  });
});

export const DELETE = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const doc = await findDoc(id);
  if (!doc) throw new ApiError(404, 'DOCUMENT_NOT_FOUND', '资料不存在');
  await requireProjectAccess(doc.projectId, 'manager');
  await prisma.$transaction([
    prisma.document.delete({ where: { id } }),
    prisma.knowledgeItem.deleteMany({ where: { source: `document:${id}` } }),
  ]);
  await unlink(doc.storagePath).catch(() => undefined);
  return json({ ok: true });
});

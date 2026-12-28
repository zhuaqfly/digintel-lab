// 节点附件：GET 列表 / POST 上传（multipart，字段 files）；文件存上传目录，节点表只追加元数据
import { Prisma, prisma } from '@digintel/db';
import type { AttachmentMeta } from '@digintel/core';
import { ApiError, handle, json } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { saveNodeAttachments } from '@/lib/uploads';

function attachmentsOf(row: { attachments: unknown }): AttachmentMeta[] {
  return Array.isArray(row.attachments) ? (row.attachments as AttachmentMeta[]) : [];
}

export const GET = handle(async (_req, ctx) => {
  await requireUser();
  const { id } = await ctx.params;
  const node = await prisma.ontologyNode.findUnique({ where: { id }, select: { attachments: true } });
  if (!node) throw new ApiError(404, 'NOT_FOUND', '节点不存在');
  return json({ attachments: attachmentsOf(node) });
});

export const POST = handle(async (req, ctx) => {
  await requireUser();
  const { id } = await ctx.params;
  const node = await prisma.ontologyNode.findUnique({ where: { id }, select: { id: true, attachments: true } });
  if (!node) throw new ApiError(404, 'NOT_FOUND', '节点不存在');

  const form = await req.formData().catch(() => null);
  if (!form) throw new ApiError(400, 'BAD_FORM', '请使用 multipart/form-data 上传');
  const metas = await saveNodeAttachments(form, id);
  const attachments = [...attachmentsOf(node), ...metas];
  await prisma.ontologyNode.update({ where: { id }, data: { attachments: attachments as unknown as Prisma.InputJsonValue } });
  return json({ attachments }, { status: 201 });
});

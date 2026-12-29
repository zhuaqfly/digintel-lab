import { prisma } from '@digintel/db';
import { ApiError, handle, json } from '@/lib/api';
import { requireProjectAccess } from '@/lib/rbac';
import { saveUploadedFiles } from '@/lib/uploads';

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  await requireProjectAccess(id);
  const documents = await prisma.document.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' } });
  return json({ documents });
});

export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const { user } = await requireProjectAccess(id, 'consultant');

  const form = await req.formData().catch(() => null);
  if (!form) throw new ApiError(400, 'BAD_FORM', '请使用 multipart/form-data 上传');
  const created = await saveUploadedFiles(form, id, user.id);
  return json({ documents: created }, { status: 201 });
});

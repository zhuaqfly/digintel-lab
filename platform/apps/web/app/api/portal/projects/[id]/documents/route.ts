// 客户门户资料上传：复用上传与解析索引
import { ApiError, handle, json } from '@/lib/api';
import { requirePortalAccess } from '@/lib/rbac';
import { saveUploadedFiles } from '@/lib/uploads';

export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const { user } = await requirePortalAccess(id);

  const form = await req.formData().catch(() => null);
  if (!form) throw new ApiError(400, 'BAD_FORM', '请使用 multipart/form-data 上传');
  const documents = await saveUploadedFiles(form, id, user.id);
  return json({ documents }, { status: 201 });
});

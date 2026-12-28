// 交付物下载：?format=markdown | docx | pptx | xlsx
import { prisma } from '@digintel/db';
import { deckFromReport, safeParseDeliverableIR, workbookFromIR } from '@digintel/ir';
import { renderDocx, renderPptx, renderXlsx } from '@digintel/renderers';
import { ApiError, ATTACHMENT_MIME, attachment, handle } from '@/lib/api';
import { requirePortalAccess } from '@/lib/rbac';

export const GET = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const artifact = await prisma.artifact.findUnique({ where: { id } });
  if (!artifact) throw new ApiError(404, 'ARTIFACT_NOT_FOUND', '交付物不存在');
  // 客户门户（client 角色）仅可下载已审批交付物；内部成员可下载全部
  const access = await requirePortalAccess(artifact.projectId);
  if (!access.can('viewer') && artifact.status !== 'approved') throw new ApiError(403, 'FORBIDDEN', '客户仅可下载已审批的交付物');

  const format = new URL(req.url).searchParams.get('format') ?? 'markdown';
  const base = artifact.title.replace(/[\\/:*?"<>|]/g, '_');

  if (format === 'markdown') {
    return new Response(artifact.content, {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${base}.md`)}`,
      },
    });
  }

  if (format in ATTACHMENT_MIME) {
    if (!artifact.ir) throw new ApiError(422, 'IR_MISSING', `该交付物没有结构化 IR，无法导出 ${format.toUpperCase()}`);
    const parsed = safeParseDeliverableIR(artifact.ir);
    if (!parsed.ok) throw new ApiError(422, 'IR_INVALID', `交付物 IR 无效：${parsed.error}`);
    const buf = format === 'docx' ? await renderDocx(parsed.ir) : format === 'pptx' ? await renderPptx(deckFromReport(parsed.ir)) : await renderXlsx(workbookFromIR(parsed.ir));
    return attachment(buf, `${base}.${format}`, format);
  }

  throw new ApiError(422, 'UNSUPPORTED_FORMAT', '仅支持 markdown / docx / pptx / xlsx');
});

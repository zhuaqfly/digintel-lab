// 评估结论导出：?format=xlsx（评分表）
import { prisma } from '@digintel/db';
import { workbookFromAssessments } from '@digintel/ir';
import { renderXlsx } from '@digintel/renderers';
import { ApiError, attachment, handle } from '@/lib/api';
import { requireProjectAccess } from '@/lib/rbac';

export const GET = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const { project } = await requireProjectAccess(id);
  const format = new URL(req.url).searchParams.get('format') ?? 'xlsx';
  if (format !== 'xlsx') throw new ApiError(422, 'UNSUPPORTED_FORMAT', '评估结论仅支持导出 xlsx');

  const rows = await prisma.assessment.findMany({ where: { projectId: id }, include: { _count: { select: { evidence: true } } }, orderBy: { createdAt: 'asc' } });
  const buf = await renderXlsx(
    workbookFromAssessments(rows.map((a) => ({ dimension: a.dimension, score: a.score, level: a.level, note: a.note, status: a.status, evidenceCount: a._count.evidence }))),
    { creator: project.name },
  );
  return attachment(buf, `${project.name.replace(/[\\/:*?"<>|]/g, '_')}-评估结论.xlsx`, 'xlsx');
});

// GET /api/projects/[id]/maturity → 咨询项目的成熟度基线（调研阶段完成时记录）与最近一次复评结果（均存于咨询项目节点属性）
import { prisma } from '@digintel/db';
import { handle, json } from '@/lib/api';
import { BASELINE_STAGE_KEY, captureMaturityBaseline, readMaturityComparison } from '@/lib/maturity';
import { requireProjectAccess } from '@/lib/rbac';

/** 项目是否已通过调研阶段：调研阶段已完成，或已进入其后的任一阶段 */
async function passedBaselineStage(projectId: string): Promise<boolean> {
  const stages = await prisma.projectStage.findMany({ where: { projectId }, select: { stageKey: true, status: true }, orderBy: { position: 'asc' } });
  const idx = stages.findIndex((s) => s.stageKey === BASELINE_STAGE_KEY);
  if (idx < 0) return false;
  return stages[idx].status === 'done' || stages.slice(idx + 1).some((s) => s.status !== 'pending');
}

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const { project } = await requireProjectAccess(id);
  const node = project.engagementNodeId ? await prisma.ontologyNode.findUnique({ where: { id: project.engagementNodeId }, select: { attrs: true } }) : null;
  const comparison = readMaturityComparison(node?.attrs);
  // 基线规则：已通过调研阶段的项目必须有基线。调研完成时未留下快照（功能上线前的存量项目）的，首次读取时把现有评估结论记为基线
  let baseline = comparison.baseline;
  if (!baseline && project.engagementNodeId && (await passedBaselineStage(id))) {
    baseline = await captureMaturityBaseline(prisma, { id, engagementNodeId: project.engagementNodeId });
  }
  return json({ baseline, current: comparison.current, baselineStageKey: BASELINE_STAGE_KEY });
});

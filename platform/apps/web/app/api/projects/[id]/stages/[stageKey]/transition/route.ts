// 阶段流转：start / complete / reopen；complete 时执行阶段门禁（block 失败 → 422 GATE_FAILED，经理可 force / confirm）
import { prisma, type ProjectStage } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { serializeStage } from '@/lib/dto';
import { BASELINE_STAGE_KEY, captureMaturityBaseline } from '@/lib/maturity';
import { runQualityChecks, type QualityIssue } from '@/lib/quality';
import { getRegistry } from '@/lib/registry';
import { hasRole, requireProjectAccess } from '@/lib/rbac';
import { nextStageStatus } from '@/lib/stages';
import { z } from 'zod';

const BodySchema = z.object({
  action: z.enum(['start', 'complete', 'reopen']),
  /** 经理人工确认门禁已满足（满足 human-confirm 检查器） */
  confirm: z.boolean().optional(),
  /** 经理强制通过阻塞项 */
  force: z.boolean().optional(),
});

type TransitionResult = { kind: 'blocked'; issues: QualityIssue[] } | { kind: 'done'; stage: ProjectStage; warnings: QualityIssue[] };

export const POST = handle(async (req, ctx) => {
  const { id, stageKey } = await ctx.params;
  const access = await requireProjectAccess(id, 'consultant');
  const input = parseWith(BodySchema, await readJson(req));
  const { action } = input;
  if ((input.confirm || input.force) && !hasRole(access.role, 'manager')) {
    throw new ApiError(403, 'FORBIDDEN', '仅项目经理可确认或强制通过阶段门禁');
  }

  const { registry } = await getRegistry();
  const result = await prisma.$transaction(async (tx): Promise<TransitionResult> => {
    const stage = await tx.projectStage.findUnique({ where: { projectId_stageKey: { projectId: id, stageKey } } });
    if (!stage) throw new ApiError(404, 'STAGE_NOT_FOUND', '阶段不存在');
    const next = nextStageStatus(stage.status, action);

    let warnings: QualityIssue[] = [];
    if (action === 'complete') {
      const issues = await runQualityChecks({
        project: { id },
        stage: { id: stage.id, gates: stage.gates, expectedDeliverables: (stage.expectedDeliverables as string[] | null) ?? [] },
        tx,
        confirm: input.confirm,
      });
      const blocking = issues.filter((i) => i.severity === 'block');
      if (blocking.length && !input.force) {
        await tx.qualityRun.create({ data: { projectId: id, stageKey, issues: toJson(issues) } });
        return { kind: 'blocked', issues };
      }
      if (blocking.length) {
        await tx.auditLog.create({ data: { projectId: id, userId: access.user.id, action: 'stage.force_complete', target: stageKey, detail: toJson({ issues: blocking }) } });
      }
      await tx.qualityRun.create({ data: { projectId: id, stageKey, issues: toJson(issues) } });
      warnings = issues.filter((i) => i.severity === 'warn');
    }

    const updated = await tx.projectStage.update({
      where: { id: stage.id },
      data: {
        status: next,
        startedAt: action === 'start' ? new Date() : stage.startedAt,
        doneAt: action === 'complete' ? new Date() : null,
      },
    });

    // 同步项目当前阶段 / 状态
    if (action === 'start') {
      await tx.project.update({ where: { id }, data: { currentStageKey: stageKey } });
    } else if (action === 'complete') {
      const remaining = await tx.projectStage.findFirst({
        where: { projectId: id, required: true, status: { not: 'done' } },
        select: { id: true },
      });
      await tx.project.update({
        where: { id },
        data: {
          currentStageKey: null,
          status: remaining ? 'active' : 'closed',
          updatedAt: new Date(),
        },
      });
      // 调研阶段完成：把此时的评估结论记为咨询项目的成熟度基线（已有基线不覆盖）
      if (stageKey === BASELINE_STAGE_KEY) {
        const project = await tx.project.findUniqueOrThrow({ where: { id }, select: { id: true, engagementNodeId: true } });
        await captureMaturityBaseline(tx, project, stageKey);
      }
    } else {
      await tx.project.update({ where: { id }, data: { currentStageKey: stageKey, status: 'active' } });
    }
    return { kind: 'done', stage: updated, warnings };
  });

  if (result.kind === 'blocked') {
    const count = result.issues.filter((i) => i.severity === 'block').length;
    return json({ error: { code: 'GATE_FAILED', message: `阶段门禁未通过：${count} 项阻塞，请处理后重试`, issues: result.issues } }, { status: 422 });
  }
  return json({ stage: serializeStage(result.stage, registry), warnings: result.warnings });
});

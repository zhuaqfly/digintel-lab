// POST /api/orchestration/runs/[runId]/artifact { title?, deliverableId? } —— 汇总编排步骤输出为 Markdown 交付物（走现有质量检查）
import { z } from 'zod';
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { irFromMarkdown, renderIrToMarkdown } from '@/lib/artifacts';
import { serializeArtifact } from '@/lib/dto';
import { syncProjectDeliverableNodes } from '@/lib/deliverableSync';
import { runToMarkdown, serializeRun } from '@/lib/orchestration';
import { runQualityChecks } from '@/lib/quality';
import { requireProjectAccess } from '@/lib/rbac';

const BodySchema = z.object({ title: z.string().trim().min(1).max(200).optional(), deliverableId: z.string().optional() });

const REVIEW_INCLUDE = { reviewer: { select: { name: true } }, _count: { select: { comments: true } } } as const;

export const POST = handle(async (req, ctx) => {
  const { runId } = await ctx.params;
  const run = await prisma.orchestrationRun.findUnique({ where: { id: runId }, include: { steps: { orderBy: { position: 'asc' } } } });
  if (!run) throw new ApiError(404, 'RUN_NOT_FOUND', '编排运行不存在');
  const { user, project } = await requireProjectAccess(run.projectId, 'consultant');
  if (!['completed', 'paused', 'failed'].includes(run.status)) throw new ApiError(409, 'RUN_NOT_FINISHED', '编排尚未结束，暂不能生成交付物');
  if (!run.steps.some((s) => s.output)) throw new ApiError(422, 'RUN_EMPTY', '编排没有任何步骤产出');
  const { title: custom, deliverableId } = parseWith(BodySchema, await readJson(req).catch(() => ({})));
  if (deliverableId) {
    const node = await prisma.ontologyNode.findUnique({ where: { id: deliverableId } });
    if (!node || node.type !== 'deliverable') throw new ApiError(422, 'DELIVERABLE_NOT_FOUND', '交付物节点不存在');
  }
  const title = custom ?? `编排成果：${run.goal.slice(0, 60)}`;

  let stageId: string | undefined;
  if (run.stageKey) {
    const stage = await prisma.projectStage.findUnique({ where: { projectId_stageKey: { projectId: run.projectId, stageKey: run.stageKey } } });
    stageId = stage?.id;
  }
  const profile = (project.clientProfile ?? {}) as Record<string, unknown>;
  const meta = { client: typeof profile.client === 'string' ? profile.client : undefined, project: project.name, date: new Date().toISOString().slice(0, 10), stage: run.stageKey ?? undefined };
  const markdown = runToMarkdown(run, run.steps);
  const ir = irFromMarkdown(title, markdown, meta);
  const content = renderIrToMarkdown(ir);
  const issues = await runQualityChecks({ project: { id: run.projectId }, artifact: { id: '', title, content, ir, status: 'draft' }, tx: prisma });
  const last = await prisma.artifact.findFirst({ where: { projectId: run.projectId, title }, orderBy: { version: 'desc' } });
  const artifact = await prisma.$transaction(async (tx) => {
    const created = await tx.artifact.create({
      data: { projectId: run.projectId, stageId, title, kind: 'markdown', ir: toJson(ir), content, quality: toJson(issues), version: (last?.version ?? 0) + 1, createdById: user.id, deliverableId: deliverableId ?? null },
      include: REVIEW_INCLUDE,
    });
    // 编排产出同样同步为企业图中的交付物实例
    await syncProjectDeliverableNodes(tx, project);
    await tx.auditLog.create({ data: { userId: user.id, projectId: run.projectId, action: 'orchestration.artifact', target: created.id, detail: toJson({ runId }) } });
    return created;
  });
  return json({ artifact: serializeArtifact(artifact), warnings: issues, run: serializeRun(run) }, { status: 201 });
});

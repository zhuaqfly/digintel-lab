// 质量检查记录：GET 列表；POST 按 stageKey / artifactId 执行一次检查并记录
import { prisma, type QualityRun } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { runQualityChecks, type QualityIssue } from '@/lib/quality';
import { requireProjectAccess } from '@/lib/rbac';
import { z } from 'zod';

function serializeRun(run: QualityRun) {
  return { id: run.id, stageKey: run.stageKey, artifactId: run.artifactId, issues: (run.issues as unknown as QualityIssue[] | null) ?? [], createdAt: run.createdAt };
}

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  await requireProjectAccess(id);
  const runs = await prisma.qualityRun.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, take: 50 });
  return json({ runs: runs.map(serializeRun) });
});

const RunSchema = z.object({ stageKey: z.string().optional(), artifactId: z.string().optional(), confirm: z.boolean().optional() });

export const POST = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  await requireProjectAccess(id, 'consultant');
  const input = parseWith(RunSchema, await readJson(req));
  if (!input.stageKey && !input.artifactId) throw new ApiError(422, 'TARGET_REQUIRED', '需提供 stageKey 或 artifactId');

  const run = await prisma.$transaction(async (tx) => {
    let issues: QualityIssue[];
    if (input.artifactId) {
      const artifact = await tx.artifact.findUnique({ where: { id: input.artifactId } });
      if (!artifact || artifact.projectId !== id) throw new ApiError(404, 'ARTIFACT_NOT_FOUND', '交付物不存在');
      issues = await runQualityChecks({ project: { id }, artifact: { id: artifact.id, title: artifact.title, content: artifact.content, ir: artifact.ir, status: artifact.status }, tx });
    } else {
      const stage = await tx.projectStage.findUnique({ where: { projectId_stageKey: { projectId: id, stageKey: input.stageKey! } } });
      if (!stage) throw new ApiError(404, 'STAGE_NOT_FOUND', '阶段不存在');
      issues = await runQualityChecks({
        project: { id },
        stage: { id: stage.id, gates: stage.gates, expectedDeliverables: (stage.expectedDeliverables as string[] | null) ?? [] },
        tx,
        confirm: input.confirm,
      });
    }
    return tx.qualityRun.create({ data: { projectId: id, stageKey: input.stageKey ?? null, artifactId: input.artifactId ?? null, issues: toJson(issues) } });
  });
  return json({ run: serializeRun(run) }, { status: 201 });
});

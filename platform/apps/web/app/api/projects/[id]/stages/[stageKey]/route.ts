import { Prisma, prisma } from '@digintel/db';
import type { ActivityDef } from '@digintel/core';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { serializeStage } from '@/lib/dto';
import { getProjectType, getRegistry } from '@/lib/registry';
import { requireProjectAccess } from '@/lib/rbac';
import { applyStagePatch, candidateActivities, type StagePatchInput } from '@/lib/stages';
import { z } from 'zod';

const PatchSchema = z.object({
  skip: z.boolean().optional(),
  restore: z.boolean().optional(),
  reason: z.string().max(500).optional(),
  addActivities: z.array(z.string()).optional(),
  removeActivities: z.array(z.string()).optional(),
});

export const PATCH = handle(async (req, ctx) => {
  const { id, stageKey } = await ctx.params;
  await requireProjectAccess(id, 'manager');
  const patch = parseWith(PatchSchema, await readJson(req)) as StagePatchInput;
  if (!patch.skip && !patch.restore && !patch.addActivities && !patch.removeActivities) {
    throw new ApiError(422, 'PATCH_EMPTY', '未指定任何裁剪操作');
  }

  const { registry } = await getRegistry();
  const project = await prisma.project.findUnique({ where: { id } });
  if (!project) throw new ApiError(404, 'NOT_FOUND', '项目不存在');
  const type = getProjectType(registry, project.typeId);

  const stage = await prisma.projectStage.findUnique({ where: { projectId_stageKey: { projectId: id, stageKey } } });
  if (!stage) throw new ApiError(404, 'STAGE_NOT_FOUND', '阶段不存在');

  const result = applyStagePatch(
    { required: stage.required, status: stage.status, activities: stage.activities as unknown as ActivityDef[], tailoringReason: stage.tailoringReason },
    patch,
    candidateActivities(registry, type, stageKey, stage.activities as unknown as ActivityDef[]),
  );

  const updated = await prisma.projectStage.update({
    where: { id: stage.id },
    data: {
      status: result.status,
      activities: result.activities as unknown as Prisma.InputJsonValue,
      tailoringReason: result.tailoringReason,
    },
  });
  return json({ stage: serializeStage(updated, registry) });
});

import { prisma } from '@digintel/db';
import { handle, json } from '@/lib/api';
import { serializeStage } from '@/lib/dto';
import { requireProjectAccess } from '@/lib/rbac';
import { getRegistry } from '@/lib/registry';

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  await requireProjectAccess(id);
  const { registry } = await getRegistry();
  const stages = await prisma.projectStage.findMany({ where: { projectId: id }, orderBy: { position: 'asc' } });
  return json({ stages: stages.map((s) => serializeStage(s, registry)) });
});

// 单个发布：POST 全量（activate）/ 调整灰度（gray）/ 回滚（rollback）/ 停用（retire）
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { serializeRelease, transitionRelease } from '@/lib/marketplace';
import { z } from 'zod';

const BodySchema = z.object({
  action: z.enum(['activate', 'gray', 'rollback', 'retire']),
  grayPercent: z.number().int().min(1).max(100).optional(),
});

export const POST = handle(async (req, ctx) => {
  const user = await requireAdmin();
  const { id } = await ctx.params;
  const input = parseWith(BodySchema, await readJson(req));
  const release = await prisma.capabilityRelease.findUnique({ where: { id } });
  if (!release) throw new ApiError(404, 'RELEASE_NOT_FOUND', '发布记录不存在');

  const { release: updated, restored } = await transitionRelease({ release, action: input.action, grayPercent: input.grayPercent, userId: user.id });
  return json({ release: serializeRelease(updated), restored: restored ? serializeRelease(restored) : null });
});

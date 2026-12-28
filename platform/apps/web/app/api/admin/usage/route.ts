// 用量与成本看板：按日 / 用户 / 模型汇总；range=7d|30d（默认 7d）；仅管理员
import { prisma } from '@digintel/db';
import { handle, json, parseWith } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { aggregateUsage, type UsageRow } from '@/lib/llm/pricing';
import { z } from 'zod';

const QuerySchema = z.object({ range: z.enum(['7d', '30d']).optional() });

export const GET = handle(async (req) => {
  await requireAdmin();
  const url = new URL(req.url);
  // 租户过滤：按租户用户统计；未指定则统计全部
  const tenantId = url.searchParams.get('tenantId') || null;
  const { range } = parseWith(QuerySchema, { range: url.searchParams.get('range') ?? undefined });
  const days = range === '30d' ? 30 : 7;
  const since = new Date(Date.now() - days * 24 * 3600 * 1000);
  const rows = await prisma.usageRecord.findMany({
    where: { createdAt: { gte: since }, ...(tenantId ? { user: { tenantId } } : {}) },
    orderBy: { createdAt: 'asc' },
    take: 20_000,
    include: { user: { select: { name: true } } },
  });
  const usage = aggregateUsage(
    rows.map((r) => ({ id: r.id, userId: r.userId, userName: r.user.name, model: r.model, promptTokens: r.promptTokens, completionTokens: r.completionTokens, cost: r.cost, latencyMs: r.latencyMs, conversationId: r.conversationId, purpose: r.purpose, skillId: r.skillId, createdAt: r.createdAt })) as UsageRow[],
    'Asia/Shanghai',
  );
  return json({ range: days, usage });
});

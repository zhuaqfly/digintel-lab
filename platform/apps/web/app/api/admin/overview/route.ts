// 系统概览（仅管理员）：版本 / 环境 / 数据库 / 模型配置状态 / 能力目录统计 / 业务计数 / 最近审计
import { prisma } from '@digintel/db';
import pkg from '../../../../package.json';
import { handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { getRegistry } from '@/lib/registry';
import { getSettings, maskSecret } from '@/lib/settings';

export const GET = handle(async () => {
  await requireAdmin();
  const [settings, { registry, catalog }] = await Promise.all([getSettings(), getRegistry()]);
  const [dbOk, counts, recent] = await Promise.all([
    prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
    prisma.user.count().then(async (users) => ({ users, tenants: await prisma.tenant.count(), projects: await prisma.project.count() })),
    prisma.auditLog.findMany({ take: 10, orderBy: { createdAt: 'desc' }, include: { user: { select: { name: true } } } }),
  ]);
  return json({
    version: pkg.version,
    nodeEnv: process.env.NODE_ENV || 'development',
    db: { ok: dbOk },
    llm: {
      provider: settings.llm.provider,
      model: settings.llm.model,
      baseUrl: settings.llm.baseUrl || null,
      apiKey: maskSecret(settings.llm.apiKey),
      apiKeySet: Boolean(settings.llm.apiKey),
      embeddingModel: settings.llm.embeddingModel || null,
    },
    registry: { projectTypes: registry.projectTypes.size, skills: catalog.skills.size, agents: catalog.agents.size },
    counts,
    recentAudit: recent.map((r) => ({ id: r.id, action: r.action, target: r.target, userName: r.user?.name ?? null, createdAt: r.createdAt })),
  });
});

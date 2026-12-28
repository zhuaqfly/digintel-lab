// 企业转型图全量：模式 + 参考本体与企业节点 / 边 / 互动 + 校验问题 + 派生视图（优先级矩阵 / 价值链 / 复盘覆盖 / ROI / 价值视图）
import { prisma } from '@digintel/db';
import { engagementCoverage, evaluateRoi, outcomeChains, priorityMatrix, summarizeRoi, valueView } from '@digintel/core';
import { ApiError, handle, json } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { loadEnterpriseGraph } from '@/lib/ontology';

export const GET = handle(async (_req, ctx) => {
  await requireUser();
  const { id } = await ctx.params;
  if (!(await prisma.enterprise.findUnique({ where: { id }, select: { id: true } }))) throw new ApiError(404, 'NOT_FOUND', `企业不存在：${id}`);
  const eg = await loadEnterpriseGraph(id);
  const initiatives = eg.graph.nodes.filter((n) => n.type === 'initiative' && n.enterpriseId === id && n.roi);
  // 价值视图：每个交付物节点上已绑定的 Artifact 数
  const artifactRows = await prisma.artifact.groupBy({ by: ['deliverableId'], where: { deliverableId: { not: null } }, _count: { id: true } });
  const artifactCount = Object.fromEntries(artifactRows.map((r) => [r.deliverableId, r._count.id]));
  return json({
    enterprise: { id: eg.enterprise.id, name: eg.enterprise.name, industry: eg.enterprise.industry, profile: eg.enterprise.profile },
    schema: eg.schema,
    graph: eg.graph,
    issues: eg.issues,
    schemaInfo: { ontologyId: eg.schema.ontologyId, version: eg.schema.version, name: eg.schema.name },
    views: {
      matrix: priorityMatrix(eg.index),
      chains: outcomeChains(eg.index),
      coverage: (eg.graph.engagements ?? []).map((e) => ({ engagement: e, ...engagementCoverage(eg.index, e) })),
      roi: summarizeRoi(initiatives.map((n) => ({ roi: n.roi! }))),
      value: valueView(eg.index, artifactCount),
      roiDetails: initiatives.map((n) => {
        const r = evaluateRoi(n.roi!);
        return { id: n.id, name: n.name, horizon: String(n.attrs?.horizon ?? ''), investment: n.roi!.investment, annualCost: n.roi!.annualCost, annualBenefit: r.annualBenefit, annualNet: r.annualNet, npv: r.npv, irr: r.irr, paybackYear: r.paybackYear, roi: r.roi };
      }),
    },
  });
});

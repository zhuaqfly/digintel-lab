// 在企业图上新增节点：zod 形状校验 → 本体规则（类型属性 / 成熟度 / ROI）→ 写入
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { loadEnterpriseGraph, loadSchema, nextNodeId, nodeProblems, NodeCreateSchema, invalidOntology } from '@/lib/ontology';

export const POST = handle(async (req, ctx) => {
  await requireUser();
  const { id } = await ctx.params;
  const body = parseWith(NodeCreateSchema, await readJson(req));
  const enterprise = await prisma.enterprise.findUnique({ where: { id }, select: { id: true } });
  if (!enterprise) throw new ApiError(404, 'NOT_FOUND', `企业不存在：${id}`);
  const schema = await loadSchema();
  const eg = await loadEnterpriseGraph(id);
  const node = {
    id: nextNodeId(eg.graph, id, body.type),
    type: body.type,
    name: body.name,
    summary: body.summary,
    status: body.status ?? 'hypothesis',
    attrs: body.attrs,
    maturity: body.maturity,
    roi: body.roi,
    refs: body.refs ?? [],
    enterpriseId: id,
  };
  const problems = nodeProblems(schema, node);
  if (problems.length) throw invalidOntology(problems);
  const row = await prisma.ontologyNode.create({
    data: { ...node, attrs: body.attrs ? toJson(body.attrs) : undefined, maturity: body.maturity ? toJson(body.maturity) : undefined, roi: body.roi ? toJson(body.roi) : undefined },
  });
  return json({ node: row }, { status: 201 });
});

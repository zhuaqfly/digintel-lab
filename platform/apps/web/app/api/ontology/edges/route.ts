// 边：新增（端点类型按本体模式校验）/ 删除（query: fromId, toId, type）
import { prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { EdgeCreateSchema, edgeProblems, invalidOntology, loadSchema, rowToNode } from '@/lib/ontology';

export const POST = handle(async (req) => {
  await requireUser();
  const body = parseWith(EdgeCreateSchema, await readJson(req));
  const [from, to] = await Promise.all([prisma.ontologyNode.findUnique({ where: { id: body.fromId } }), prisma.ontologyNode.findUnique({ where: { id: body.toId } })]);
  if (!from || !to) throw new ApiError(404, 'NOT_FOUND', '边的端点节点不存在');
  const problems = edgeProblems(await loadSchema(), rowToNode(from), rowToNode(to), body.type);
  if (problems.length) throw invalidOntology(problems);
  const edge = await prisma.ontologyEdge.upsert({
    where: { fromId_type_toId: { fromId: body.fromId, toId: body.toId, type: body.type } },
    update: {},
    create: { fromId: body.fromId, toId: body.toId, type: body.type },
  });
  return json({ edge }, { status: 201 });
});

export const DELETE = handle(async (req) => {
  await requireUser();
  const url = new URL(req.url);
  const where = { fromId: url.searchParams.get('fromId') ?? '', toId: url.searchParams.get('toId') ?? '', type: url.searchParams.get('type') ?? '' };
  if (!where.fromId || !where.toId || !where.type) throw new ApiError(422, 'VALIDATION', '需要 fromId / toId / type');
  const result = await prisma.ontologyEdge.deleteMany({ where });
  if (!result.count) throw new ApiError(404, 'NOT_FOUND', '边不存在');
  return json({ ok: true });
});

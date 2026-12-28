// 编辑节点（名称 / 摘要 / 状态 / 属性 / 成熟度 / ROI / 引用）：合并后按本体规则校验，失败 422
import { Prisma, prisma } from '@digintel/db';
import type { OntologyNode } from '@digintel/core';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { invalidOntology, loadSchema, nodeProblems, NodePatchSchema, rowToNode } from '@/lib/ontology';

export const PATCH = handle(async (req, ctx) => {
  await requireUser();
  const { id } = await ctx.params;
  const existing = await prisma.ontologyNode.findUnique({ where: { id } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', '节点不存在');
  const body = parseWith(NodePatchSchema, await readJson(req));

  const data: Prisma.OntologyNodeUpdateInput = {};
  if (body.name !== undefined) data.name = body.name;
  if (body.summary !== undefined) data.summary = body.summary;
  if (body.status !== undefined) data.status = body.status;
  if (body.attrs !== undefined) data.attrs = toJson(body.attrs);
  if (body.maturity !== undefined) data.maturity = body.maturity ? toJson(body.maturity) : Prisma.DbNull;
  if (body.roi !== undefined) data.roi = body.roi ? toJson(body.roi) : Prisma.DbNull;
  if (body.refs !== undefined) data.refs = body.refs;

  const current = rowToNode(existing);
  const merged: OntologyNode = {
    ...current,
    name: body.name ?? current.name,
    summary: body.summary === undefined ? current.summary : (body.summary ?? undefined),
    status: body.status ?? current.status,
    attrs: body.attrs ?? current.attrs,
    maturity: body.maturity === undefined ? current.maturity : (body.maturity ?? undefined),
    roi: body.roi === undefined ? current.roi : (body.roi ?? undefined),
    refs: body.refs ?? current.refs,
  };
  const problems = nodeProblems(await loadSchema(), merged);
  if (problems.length) throw invalidOntology(problems);
  const row = await prisma.ontologyNode.update({ where: { id }, data });
  return json({ node: row });
});

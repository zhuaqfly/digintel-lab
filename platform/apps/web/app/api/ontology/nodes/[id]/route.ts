// 编辑节点（名称 / 摘要 / 状态 / 属性 / 成熟度 / ROI / 引用）：合并后按本体规则校验，失败 422
// 删除节点：项目自动同步 / 被项目绑定的节点不可删（409 NODE_LOCKED）；关系随节点级联删除，附件目录在提交后清理
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { Prisma, prisma } from '@digintel/db';
import type { OntologyNode } from '@digintel/core';
import { ApiError, handle, json, parseWith, readJson, toJson } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { invalidOntology, loadSchema, nodeDeletionBlocker, nodeProblems, NodePatchSchema, rowToNode } from '@/lib/ontology';
import { uploadsRoot } from '@/lib/uploads';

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

export const DELETE = handle(async (_req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const existing = await prisma.ontologyNode.findUnique({ where: { id } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', '节点不存在');
  // 被项目手动绑定为咨询项目节点的不可删
  const boundProject = await prisma.project.findFirst({ where: { engagementNodeId: id }, select: { name: true } });
  const blocker = nodeDeletionBlocker(rowToNode(existing), boundProject);
  if (blocker) throw new ApiError(409, 'NODE_LOCKED', blocker);

  await prisma.$transaction(async (tx) => {
    await tx.auditLog.create({
      data: {
        userId: user.id,
        action: 'ontology.node.delete',
        target: id,
        detail: toJson({ type: existing.type, name: existing.name, enterpriseId: existing.enterpriseId }),
      },
    });
    // 节点的全部关系（from / to）随节点级联删除
    await tx.ontologyNode.delete({ where: { id } });
  });
  // 提交后再清理附件目录；清理失败不影响删除结果
  try {
    await rm(path.join(uploadsRoot(), 'ontology', id), { recursive: true, force: true });
  } catch {
    // 目录不存在或被占用时忽略
  }
  return json({ ok: true });
});

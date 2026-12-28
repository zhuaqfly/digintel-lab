// 可被交付物「定义」的企业对象：specifies 关系允许的目标类型（全局参考节点 + ?enterpriseId 企业节点），按类型分组排序；
// ?deliverableId 给出该交付物类型在参考本体中已定义的对象（生成交付物时默认勾选）
import { prisma } from '@digintel/db';
import { handle, json, parseWith } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { loadSchema } from '@/lib/ontology';
import { z } from 'zod';

const QuerySchema = z.object({ enterpriseId: z.string().min(1).optional(), deliverableId: z.string().min(1).optional() });

export interface SpecifiableOption {
  id: string;
  name: string;
  type: string;
  typeName: string;
  enterpriseId: string | null;
}

export const GET = handle(async (req) => {
  await requireUser();
  const query = parseWith(QuerySchema, Object.fromEntries(new URL(req.url).searchParams));
  const schema = await loadSchema();
  const types = schema.relationTypes.find((r) => r.key === 'specifies')?.to ?? [];
  const typeName = new Map(schema.nodeTypes.map((t) => [t.key, t.name]));
  const rows = await prisma.ontologyNode.findMany({
    where: { type: { in: types }, OR: [{ enterpriseId: null }, ...(query.enterpriseId ? [{ enterpriseId: query.enterpriseId }] : [])] },
    select: { id: true, name: true, type: true, enterpriseId: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
  const candidates: SpecifiableOption[] = rows
    .map((r) => ({ id: r.id, name: r.name, type: r.type, typeName: typeName.get(r.type) ?? r.type, enterpriseId: r.enterpriseId }))
    .sort((a, b) => types.indexOf(a.type) - types.indexOf(b.type) || a.name.localeCompare(b.name, 'zh-CN'));
  const defaults = query.deliverableId
    ? (await prisma.ontologyEdge.findMany({ where: { fromId: query.deliverableId, type: 'specifies' }, select: { toId: true } })).map((e) => e.toId).filter((id) => candidates.some((c) => c.id === id))
    : [];
  return json({ candidates, defaults });
});

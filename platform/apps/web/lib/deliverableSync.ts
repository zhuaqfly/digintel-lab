// 交付物 ↔ 企业图谱同步：项目生成的每份 Artifact 在企业图中对应一个交付物实例节点（type deliverable，attrs 带 platformProjectId / platformArtifactId），
// 连边：咨询项目 —produces→ 实例、实例 —specifies→ 勾选的定义对象（attrs.specifies 记录勾选的对象 id）、同一项目内按阶段顺序 实例 —depends_on→ 前一阶段的实例；
// 项目删除 / 换企业时回收这些节点
import { prisma, type Prisma } from '@digintel/db';
import type { OntologyGraph, OntologyNode } from '@digintel/core';
import { ApiError, toJson } from '@/lib/api';
import { loadEnterpriseGraph, nextNodeId } from '@/lib/ontology';

type Tx = Prisma.TransactionClient | typeof prisma;

export interface DeliverableSyncProject {
  id: string;
  enterpriseId: string | null;
  engagementNodeId: string | null;
}

/** 项目阶段 key → 交付物所属六阶段（deliverable.stage 枚举）；Artifact 绑定了交付物类型时以类型的阶段为准 */
export const STAGE_PHASE: Record<string, string> = { mobilize: 'strategy', investigate: 'diagnosis', design: 'design', validate: 'design', deliver: 'implement', operate: 'evolve' };

const attr = (n: { attrs?: unknown }, key: string) => (n.attrs as Record<string, unknown> | null | undefined)?.[key];
const edgeKey = (e: { fromId: string; type: string; toId: string }) => `${e.fromId}|${e.type}|${e.toId}`;

/** 项目在企业图中的交付物实例节点（attrs.platformProjectId = 项目 id） */
export function projectDeliverableNodes(graph: Pick<OntologyGraph, 'nodes'>, projectId: string) {
  return graph.nodes.filter((n) => n.type === 'deliverable' && n.enterpriseId && attr(n, 'platformProjectId') === projectId) satisfies OntologyNode[];
}

export interface SyncOptions {
  /** 本次生成时勾选的定义对象（覆盖该 Artifact 实例节点上的 specifies） */
  specifiesFor?: { artifactId: string; ids: string[] };
}

/** 把项目的全部交付物同步为企业图中的实例节点并重算三类边；返回写入的节点与边数量 */
export async function syncProjectDeliverableNodes(tx: Tx, project: DeliverableSyncProject, opts: SyncOptions = {}): Promise<{ nodes: number; edges: number }> {
  if (!project.enterpriseId) return { nodes: 0, edges: 0 };
  const artifacts = await tx.artifact.findMany({ where: { projectId: project.id }, include: { stage: { select: { stageKey: true } } }, orderBy: { createdAt: 'asc' } });
  const { schema, graph } = await loadEnterpriseGraph(project.enterpriseId);
  const phaseDef = schema.nodeTypes.find((t) => t.key === 'deliverable')?.properties.find((p) => p.name === 'stage');
  const phaseOrder = new Map((phaseDef?.enum ?? []).map((p, i) => [p, i]));
  const specTypes = new Set(schema.relationTypes.find((r) => r.key === 'specifies')?.to ?? []);
  const owned = projectDeliverableNodes(graph, project.id).filter((n) => n.enterpriseId === project.enterpriseId);
  const byArtifact = new Map(owned.map((n) => [String(attr(n, 'platformArtifactId')), n]));
  const stale = owned.filter((n) => !artifacts.some((a) => a.id === attr(n, 'platformArtifactId')));
  if (stale.length) await tx.ontologyNode.deleteMany({ where: { id: { in: stale.map((n) => n.id) } } });
  const definitions = new Map(graph.nodes.filter((n) => n.type === 'deliverable' && !owned.includes(n)).map((n) => [n.id, n]));
  const hasEngagement = !!project.engagementNodeId && graph.nodes.some((n) => n.id === project.engagementNodeId);
  // 本次勾选的定义对象：必须是企业图（含全局）中 specifies 允许的目标类型
  const override = opts.specifiesFor?.artifactId ? opts.specifiesFor : undefined;
  if (override) {
    const invalid = override.ids.filter((id) => {
      const target = graph.nodes.find((n) => n.id === id);
      return !target || !specTypes.has(target.type) || (target.enterpriseId && target.enterpriseId !== project.enterpriseId);
    });
    if (invalid.length) throw new ApiError(422, 'SPECIFIES_INVALID', `定义对象不存在或类型不允许：${invalid.join('、')}`);
  }
  // 本事务内新建的节点 id，避免 nextNodeId 重复分配
  const local: { id: string }[] = [];
  const instances: { nodeId: string; phase: string; specifies: string[] }[] = [];
  for (const a of artifacts) {
    const def = a.deliverableId ? definitions.get(a.deliverableId) : undefined;
    const phase = String(attr(def ?? {}, 'stage') ?? '') || STAGE_PHASE[a.stage?.stageKey ?? ''] || '';
    // 既没绑定交付物类型、也不属于任何阶段的交付物不进入企业图
    if (!phase) continue;
    const existing = byArtifact.get(a.id);
    const specifies = override?.artifactId === a.id ? override.ids : existing ? ((attr(existing, 'specifies') as string[] | undefined) ?? []) : [];
    const attrs = { stage: phase, platformProjectId: project.id, platformArtifactId: a.id, version: a.version, ...(a.deliverableId ? { deliverableId: a.deliverableId } : {}), specifies };
    const phaseName = phaseDef?.enumLabels?.[phase] ?? phase;
    const data = { name: a.title, summary: `v${a.version} · ${phaseName}`, status: a.status === 'approved' ? 'confirmed' : 'hypothesis', attrs: toJson(attrs) };
    let nodeId: string;
    if (existing) {
      nodeId = existing.id;
      await tx.ontologyNode.update({ where: { id: nodeId }, data });
    } else {
      nodeId = nextNodeId({ ...graph, nodes: [...graph.nodes, ...local] } as unknown as OntologyGraph, project.enterpriseId, 'deliverable');
      local.push({ id: nodeId });
      await tx.ontologyNode.create({ data: { id: nodeId, type: 'deliverable', enterpriseId: project.enterpriseId, ...data } });
    }
    instances.push({ nodeId, phase, specifies });
  }
  let edges = 0;
  for (const inst of instances) {
    const order = phaseOrder.get(inst.phase) ?? 99;
    const wanted: { fromId: string; type: string; toId: string }[] = [];
    if (hasEngagement) wanted.push({ fromId: project.engagementNodeId!, type: 'produces', toId: inst.nodeId });
    for (const targetId of inst.specifies) {
      const target = graph.nodes.find((n) => n.id === targetId);
      if (target && specTypes.has(target.type) && (!target.enterpriseId || target.enterpriseId === project.enterpriseId)) wanted.push({ fromId: inst.nodeId, type: 'specifies', toId: targetId });
    }
    // 依赖链：指向同一项目内最近的前一个有交付物的阶段（跳过没有交付物的阶段）
    const prevOrders = instances.filter((o) => o !== inst).map((o) => phaseOrder.get(o.phase) ?? 99).filter((o) => o < order);
    const prev = prevOrders.length ? Math.max(...prevOrders) : null;
    if (prev !== null) {
      for (const o of instances) {
        if (o !== inst && (phaseOrder.get(o.phase) ?? 99) === prev) wanted.push({ fromId: inst.nodeId, type: 'depends_on', toId: o.nodeId });
      }
    }
    const current = graph.edges.filter((e) => e.fromId === inst.nodeId || e.toId === inst.nodeId);
    const keep = new Set(wanted.map(edgeKey));
    const drop = current.filter((e) => !keep.has(edgeKey(e)) && ((e.type === 'produces' && e.toId === inst.nodeId) || ((e.type === 'specifies' || e.type === 'depends_on') && e.fromId === inst.nodeId)));
    if (drop.length) await tx.ontologyEdge.deleteMany({ where: { OR: drop.map((e) => ({ fromId: e.fromId, type: e.type, toId: e.toId })) } });
    for (const e of wanted) {
      await tx.ontologyEdge.upsert({ where: { fromId_type_toId: { fromId: e.fromId, type: e.type, toId: e.toId } }, create: e, update: {} });
      edges += 1;
    }
  }
  return { nodes: instances.length, edges };
}

/** 回收项目在企业图中的交付物实例节点（项目删除或换企业前调用；边随节点级联删除） */
export async function releaseProjectDeliverableNodes(tx: Tx, projectId: string, enterpriseId: string | null): Promise<number> {
  if (!enterpriseId) return 0;
  const { graph } = await loadEnterpriseGraph(enterpriseId);
  const owned = projectDeliverableNodes(graph, projectId).filter((n) => n.enterpriseId === enterpriseId);
  if (!owned.length) return 0;
  await tx.ontologyNode.deleteMany({ where: { id: { in: owned.map((n) => n.id) } } });
  return owned.length;
}

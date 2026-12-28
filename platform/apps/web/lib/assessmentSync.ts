// 项目评估结论 ↔ 企业图谱同步：把项目评估（按主成熟度模型的维度）写成企业图中的评估节点，并连到该维度的差距能力（identifies_gap）、
// 所影响的成效（affects）与咨询项目节点（engagement → addresses）；项目删除 / 换企业时回收这些节点。另提供对话后的自动提取（不改动已确认的结论）
import { prisma, type Prisma } from '@digintel/db';
import type { OntologyGraph, OntologyNode } from '@digintel/core';
import { toJson } from '@/lib/api';
import { AssessmentInputSchema, extractAssessments, linkOutcomes, matchDimensionName, upsertAssessments, type AssessmentInput } from '@/lib/assessments';
import { loadEnterpriseGraph, loadSchema, nextNodeId, primaryMaturityModel } from '@/lib/ontology';

type Tx = Prisma.TransactionClient | typeof prisma;

export interface ProjectRef {
  id: string;
  enterpriseId: string | null;
  engagementNodeId: string | null;
}

const NAME_MAX = 60;
const attr = (n: { attrs?: unknown }, key: string) => (n.attrs as Record<string, unknown> | null | undefined)?.[key];

/** 企业图谱中的成效名清单（提取提示词的候选，模型只能从中选用）；企业图 = 全局节点（enterpriseId 为空）+ 企业自有节点 */
export async function enterpriseOutcomeNames(enterpriseId: string | null): Promise<string[]> {
  const rows = await prisma.ontologyNode.findMany({ where: { type: 'outcome', OR: [{ enterpriseId: null }, ...(enterpriseId ? [{ enterpriseId }] : [])] }, select: { name: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  return rows.map((r) => r.name);
}

/** 项目在本企业图中的评估节点（attrs.platformAssessmentId = 评估行 id） */
export function projectAssessmentNodes(graph: Pick<OntologyGraph, 'nodes'>, projectId: string) {
  return graph.nodes.filter((n) => n.type === 'assessment' && attr(n, 'platformProjectId') === projectId) satisfies OntologyNode[];
}

/** 把项目的全部评估结论同步为企业图中的评估节点；返回写入的节点与边数量 */
export async function syncProjectAssessmentNodes(tx: Tx, project: ProjectRef): Promise<{ nodes: number; edges: number }> {
  if (!project.enterpriseId) return { nodes: 0, edges: 0 };
  const rows = await tx.assessment.findMany({ where: { projectId: project.id } });
  const { schema, graph } = await loadEnterpriseGraph(project.enterpriseId);
  const primary = primaryMaturityModel(schema);
  if (!primary) return { nodes: 0, edges: 0 };
  const owned = projectAssessmentNodes(graph, project.id).filter((n) => n.enterpriseId === project.enterpriseId);
  const byAssessment = new Map(owned.map((n) => [String(attr(n, 'platformAssessmentId')), n]));
  const caps = graph.nodes.filter((n) => n.type === 'capability' && n.enterpriseId === project.enterpriseId && n.maturity);
  const hasEngagement = !!project.engagementNodeId && graph.nodes.some((n) => n.id === project.engagementNodeId);
  const stale = rows.length ? owned.filter((n) => !rows.some((r) => r.id === attr(n, 'platformAssessmentId'))) : owned;
  if (stale.length) await tx.ontologyNode.deleteMany({ where: { id: { in: stale.map((n) => n.id) } } });
  // 本事务内新建的节点 id，避免 nextNodeId 重复分配
  const local: { id: string }[] = [];
  let edges = 0;
  for (const row of rows) {
    const dimKey = primary.dimensions?.find((d) => d.name === row.dimension)?.key;
    const gapCaps = dimKey ? caps.filter((c) => c.maturity!.model === primary.key && c.maturity!.dimension === dimKey) : caps.filter((c) => c.name === row.dimension);
    const existing = byAssessment.get(row.id);
    // kind 必须是本体枚举值（gap = 差距分析）；用 source 标记来源为项目评估，成熟度页据此叠加「咨询诊断」
    const attrs = { kind: 'gap', source: 'project-assessment', platformProjectId: project.id, platformAssessmentId: row.id, dimension: row.dimension, score: row.score, level: row.level, outcomes: row.outcomes };
    const name = row.note ? `${row.dimension}：${row.note}` : `${row.dimension}（${row.level}）`;
    const data = {
      name: name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1)}…` : name,
      summary: `${row.level} · ${row.status === 'confirmed' ? '已确认' : '草稿'}`,
      status: row.status === 'confirmed' ? 'confirmed' : 'hypothesis',
      attrs: toJson(attrs),
    };
    let nodeId: string;
    if (existing) {
      nodeId = existing.id;
      await tx.ontologyNode.update({ where: { id: nodeId }, data });
    } else {
      nodeId = nextNodeId({ ...graph, nodes: [...graph.nodes, ...local] } as unknown as OntologyGraph, project.enterpriseId, 'assessment');
      local.push({ id: nodeId });
      await tx.ontologyNode.create({ data: { id: nodeId, type: 'assessment', enterpriseId: project.enterpriseId, ...data } });
    }
    // 连边：咨询项目 → addresses → 评估；评估 → identifies_gap → 该维度的能力；评估 → affects → 所影响的成效（名称精确 / 模糊匹配企业成效节点）
    const wanted: { fromId: string; type: string; toId: string }[] = [];
    if (hasEngagement) wanted.push({ fromId: project.engagementNodeId!, type: 'addresses', toId: nodeId });
    for (const c of gapCaps) wanted.push({ fromId: nodeId, type: 'identifies_gap', toId: c.id });
    const outcomeNames = graph.nodes.filter((n) => n.type === 'outcome' && (!n.enterpriseId || n.enterpriseId === project.enterpriseId)).map((n) => n.name);
    const matchedTarget = (name: string) => {
      const matched = matchDimensionName(name, outcomeNames);
      return matched ? graph.nodes.find((n) => n.type === 'outcome' && (!n.enterpriseId || n.enterpriseId === project.enterpriseId) && n.name === matched) : undefined;
    };
    const hit = new Set<string>();
    for (const name of row.outcomes) {
      const target = matchedTarget(name);
      if (target && !hit.has(target.id)) {
        hit.add(target.id);
        wanted.push({ fromId: nodeId, type: 'affects', toId: target.id });
      }
    }
    const current = graph.edges.filter((e) => e.fromId === nodeId || e.toId === nodeId);
    const keep = new Set(wanted.map((e) => `${e.fromId}|${e.type}|${e.toId}`));
    const drop = current.filter((e) => !keep.has(`${e.fromId}|${e.type}|${e.toId}`) && (e.type === 'addresses' || e.type === 'identifies_gap' || e.type === 'affects'));
    if (drop.length) await tx.ontologyEdge.deleteMany({ where: { OR: drop.map((e) => ({ fromId: e.fromId, type: e.type, toId: e.toId })) } });
    for (const e of wanted) {
      await tx.ontologyEdge.upsert({ where: { fromId_type_toId: { fromId: e.fromId, type: e.type, toId: e.toId } }, create: e, update: {} });
      edges += 1;
    }
  }
  return { nodes: rows.length, edges };
}

/** 回收项目在企业图中的评估节点（项目删除或换企业前调用；边随节点级联删除） */
export async function releaseProjectAssessmentNodes(tx: Tx, projectId: string, enterpriseId: string | null): Promise<number> {
  if (!enterpriseId) return 0;
  const { graph } = await loadEnterpriseGraph(enterpriseId);
  const owned = projectAssessmentNodes(graph, projectId).filter((n) => n.enterpriseId === enterpriseId);
  if (!owned.length) return 0;
  await tx.ontologyNode.deleteMany({ where: { id: { in: owned.map((n) => n.id) } } });
  return owned.length;
}

/** 对话后自动提取：只新增 / 更新草稿，已确认的结论保持不变；结果同步到企业图。失败只记日志，不影响对话 */
export async function autoExtractAssessments(projectId: string, conversationId: string, userId: string): Promise<{ extracted: number; skipped: number; dropped: number }> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true, enterpriseId: true, engagementNodeId: true, currentStageKey: true } });
  if (!project) return { extracted: 0, skipped: 0, dropped: 0 };
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { stage: { select: { stageKey: true } } } });
  const messages = await prisma.message.findMany({ where: { conversationId }, orderBy: { createdAt: 'asc' }, select: { id: true, role: true, content: true } });
  if (messages.length < 2) return { extracted: 0, skipped: 0, dropped: 0 };
  const maturity = project.enterpriseId ? primaryMaturityModel(await loadSchema()) : undefined;
  const signal = AbortSignal.timeout(120_000);
  const { rows, dropped } = await extractAssessments(messages, signal, maturity);
  const existing = await prisma.assessment.findMany({ where: { projectId }, select: EXISTING_SELECT });
  const confirmed = new Set(existing.filter((a) => a.status === 'confirmed').map((a) => a.dimension));
  const apply = rows.filter((r) => !confirmed.has(r.dimension));
  const outcomeNames = await enterpriseOutcomeNames(project.enterpriseId);
  const merged = await linkMissingOutcomes(messages, existing, apply, outcomeNames, signal);
  const stageKey = conversation?.stage?.stageKey ?? project.currentStageKey;
  await prisma.$transaction(async (tx) => {
    await upsertAssessments(tx, projectId, merged, { stageKey });
    await syncProjectAssessmentNodes(tx, project);
    await tx.auditLog.create({ data: { projectId, userId, action: 'assessment.auto_extract', target: conversationId, detail: { count: merged.length, skipped: rows.length - apply.length, dropped, linked: merged.length - apply.length } } });
  });
  return { extracted: merged.length, skipped: rows.length - apply.length, dropped };
}

export const EXISTING_SELECT = { dimension: true, status: true, outcomes: true, score: true, level: true, note: true } as const;
type ExistingRow = Prisma.AssessmentGetPayload<{ select: typeof EXISTING_SELECT }>;

/**
 * 成效关联：对话里给出评估结论时，模型会被引导说明「差距影响哪些成效」，这里为尚未关联成效的草稿结论补充该信息（名称只能来自企业成效清单）。
 * 本次未重新提取到、但尚未关联成效的既有草稿行按现有分数一并带回（不改分、不动已确认结论），从而在同步时连上 affects 边。
 */
export async function linkMissingOutcomes(
  messages: Parameters<typeof linkOutcomes>[0],
  existing: ExistingRow[],
  apply: AssessmentInput[],
  outcomeNames: readonly string[],
  signal: AbortSignal,
): Promise<AssessmentInput[]> {
  const stale = existing.filter((a) => a.status !== 'confirmed' && !a.outcomes.length && !apply.some((r) => r.dimension === a.dimension && r.outcomes.length));
  const target: AssessmentInput[] = [...apply.filter((r) => !r.outcomes.length), ...stale.map((a) => ({ dimension: a.dimension, score: a.score, level: a.level, note: a.note ?? undefined, outcomes: [], evidence: [] }))];
  if (target.length && outcomeNames.length) {
    const linked = await linkOutcomes(messages, target, outcomeNames, signal);
    for (const r of target) if (!r.outcomes.length) r.outcomes = linked[r.dimension] ?? [];
  }
  const extra = target.filter((r) => r.outcomes.length && !apply.some((a) => a.dimension === r.dimension));
  return [...apply, ...extra.map((r) => AssessmentInputSchema.parse(r))];
}

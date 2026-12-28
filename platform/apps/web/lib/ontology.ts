// 本体加载与视图计算：模式（数据库活动版本，缺失时回退种子 JSON）+ 参考本体 + 企业图 → 校验 → 索引
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { ApiError } from '@/lib/api';
import { z } from 'zod';
import { prisma, type Enterprise, type OntologyEdge as EdgeRow, type OntologyNode as NodeRow } from '@digintel/db';
import {
  BENEFIT_CATEGORIES,
  BENEFIT_CATEGORY_NAMES,
  evaluateRoi,
  indexGraph,
  mergeGraphs,
  outgoing,
  parseOntologySchema,
  priorityMatrix,
  summarizeRoi,
  validateGraph,
  type MaturityModel,
  type MaturityAssessment,
  type AttachmentMeta,
  type OntologyEdge,
  type OntologyEngagement,
  type OntologyGraph,
  type OntologyIssue,
  type OntologyNode,
  type OntologySchema,
  type RoiModel,
} from '@digintel/core';
import type { GraphIndex } from '@digintel/core';

export function seedOntologyDir(): string {
  return process.env.DIGINTEL_ONTOLOGY_DIR ?? path.resolve(process.cwd(), '../../packages/db/seed/ontology');
}

let schemaCache: Promise<OntologySchema> | null = null;

/** 活动版本的本体模式（进程级缓存；模式通过种子升级，不在页面上编辑） */
export async function loadSchema(): Promise<OntologySchema> {
  schemaCache ??= (async () => {
    const row = await prisma.ontologySchema.findFirst({ where: { status: 'active' }, orderBy: { createdAt: 'desc' } });
    const raw = row ? row.definition : JSON.parse(readFileSync(path.join(seedOntologyDir(), 'schema.json'), 'utf8'));
    const parsed = parseOntologySchema(raw);
    if (parsed.issues.length || !parsed.value) throw new Error(`本体模式无效：${parsed.issues.map((i) => i.message).join('；')}`);
    return parsed.value;
  })();
  return schemaCache;
}

export function rowToNode(row: NodeRow): OntologyNode {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    summary: row.summary ?? undefined,
    status: row.status as OntologyNode['status'],
    sortOrder: row.sortOrder,
    attrs: (row.attrs ?? undefined) as Record<string, unknown> | undefined,
    maturity: (row.maturity ?? undefined) as MaturityAssessment | undefined,
    roi: (row.roi ?? undefined) as RoiModel | undefined,
    refs: row.refs,
    attachments: (row.attachments as unknown as AttachmentMeta[] | null) ?? undefined,
    enterpriseId: row.enterpriseId,
  };
}

function toEdge(row: EdgeRow): OntologyEdge {
  return { fromId: row.fromId, toId: row.toId, type: row.type as OntologyEdge['type'] };
}

export interface EnterpriseGraph {
  enterprise: Enterprise;
  schema: OntologySchema;
  /** 参考本体 + 企业图合并后的完整图 */
  graph: OntologyGraph;
  index: GraphIndex;
  /** 结构校验问题（正常为空） */
  issues: OntologyIssue[];
}

export interface EnterpriseListItem {
  id: string;
  name: string;
  industry: string;
  nodes: number;
  engagements: number;
  projects: number;
}

// ── 节点 / 边的输入校验（zod 形状 → 再交 core 做本体规则校验）─────────────────

export const MaturityInputSchema = z.object({
  model: z.string().trim().min(1),
  dimension: z.string().trim().min(1).optional(),
  current: z.number().int().min(1).max(5),
  target: z.number().int().min(1).max(5).optional(),
  evidence: z.string().trim().max(1000).optional(),
  note: z.string().trim().max(1000).optional(),
});

export const RoiInputSchema = z.object({
  investment: z.number().positive(),
  annualCost: z.number().min(0),
  horizonYears: z.number().int().min(1).max(30),
  discountRate: z.number().min(0).max(1).optional(),
  benefits: z
    .array(z.object({ category: z.enum(BENEFIT_CATEGORIES), description: z.string().trim().min(1).max(200), annual: z.number().positive(), attribution: z.number().gt(0).max(1), probability: z.number().gt(0).max(1).optional() }))
    .min(1),
});

const refsSchema = z.array(z.string().trim().min(1).max(500)).max(20);

export const NodeCreateSchema = z.object({
  type: z.string().trim().min(1),
  name: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(2000).optional(),
  status: z.enum(['hypothesis', 'confirmed']).optional(),
  attrs: z.record(z.unknown()).optional(),
  maturity: MaturityInputSchema.optional(),
  roi: RoiInputSchema.optional(),
  refs: refsSchema.optional(),
});

export const NodePatchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  summary: z.string().trim().max(2000).nullable().optional(),
  status: z.enum(['hypothesis', 'confirmed']).optional(),
  attrs: z.record(z.unknown()).optional(),
  maturity: MaturityInputSchema.nullable().optional(),
  roi: RoiInputSchema.nullable().optional(),
  refs: refsSchema.optional(),
});

export const EdgeCreateSchema = z.object({ fromId: z.string().trim().min(1), toId: z.string().trim().min(1), type: z.string().trim().min(1) });

/** 把校验问题转为 422 */
export function invalidOntology(problems: OntologyIssue[]): ApiError {
  return new ApiError(422, 'ONTOLOGY_INVALID', problems.map((p) => `${p.nodeId ?? p.edgeId ?? ''} ${p.message}`.trim()).join('；'));
}

export async function listEnterprises(): Promise<EnterpriseListItem[]> {
  const rows = await prisma.enterprise.findMany({ include: { _count: { select: { nodes: true, engagements: true, projects: true } } }, orderBy: { name: 'asc' } });
  return rows.map((e) => ({ id: e.id, name: e.name, industry: e.industry, nodes: e._count.nodes, engagements: e._count.engagements, projects: e._count.projects }));
}

export interface DeliverableOption {
  id: string;
  name: string;
  stage: string;
  stageName: string;
  enterpriseId: string | null;
}

/** 可绑定到 Artifact 的交付物节点：参考本体中的 + 该企业图中的，按六阶段顺序排列 */
export async function listDeliverables(enterpriseId: string | null): Promise<DeliverableOption[]> {
  const schema = await loadSchema();
  const stageDef = schema.nodeTypes.find((t) => t.key === 'deliverable')?.properties.find((p) => p.name === 'stage');
  const order = new Map((stageDef?.enum ?? []).map((k, i) => [k, i]));
  const rows = await prisma.ontologyNode.findMany({ where: { type: 'deliverable', OR: [{ enterpriseId: null }, ...(enterpriseId ? [{ enterpriseId }] : [])] } });
  return rows
    .map((r) => {
      const stage = String((r.attrs as Record<string, unknown> | null)?.stage ?? '');
      return { id: r.id, name: r.name, stage, stageName: stageDef?.enumLabels?.[stage] ?? stage, enterpriseId: r.enterpriseId };
    })
    .sort((a, b) => (order.get(a.stage) ?? 99) - (order.get(b.stage) ?? 99) || a.name.localeCompare(b.name, 'zh-CN'));
}

/** 加载企业转型图：参考节点（enterpriseId 为空）+ 企业节点；每次从数据库读取（节点可在页面编辑） */
export async function loadEnterpriseGraph(enterpriseId: string): Promise<EnterpriseGraph> {
  const enterprise = await prisma.enterprise.findUnique({ where: { id: enterpriseId } });
  if (!enterprise) throw new Error(`企业不存在：${enterpriseId}`);
  const schema = await loadSchema();
  const [nodeRows, edgeRows, engagementRows] = await Promise.all([
    prisma.ontologyNode.findMany({ where: { OR: [{ enterpriseId: null }, { enterpriseId }] }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    prisma.ontologyEdge.findMany({
      where: { OR: [{ from: { enterpriseId: null } }, { from: { enterpriseId } }] },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.ontologyEngagement.findMany({ where: { enterpriseId }, orderBy: { year: 'desc' } }),
  ]);
  const nodes = nodeRows.map(rowToNode);
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges = edgeRows.map(toEdge).filter((e) => nodeIds.has(e.fromId) && nodeIds.has(e.toId));
  const engagements: OntologyEngagement[] = engagementRows.map((e) => ({ id: e.id, nodeId: e.nodeId ?? undefined, name: e.name, year: e.year, summary: e.summary ?? undefined, diagnosis: e.diagnosis, planning: e.planning }));
  const graph = mergeGraphs(schema, { nodes, edges, engagements });
  return { enterprise, schema, graph, index: indexGraph(graph), issues: validateGraph(graph) };
}

export function nodeTypeDef(schema: OntologySchema, type: string) {
  return schema.nodeTypes.find((t) => t.key === type);
}

/** 主成熟度模型：schema 中第一个带维度的模型（当前为数智化成熟度模型）；项目评估结论与企业上下文按它取维度与等级 */
export function primaryMaturityModel(schema: OntologySchema): MaturityModel | undefined {
  return schema.maturityModels.find((m) => m.dimensions && m.dimensions.length);
}

/** 新节点 id：<enterprise>.<类型缩写>.<两位序号>，序号在同类节点上递增 */
export function nextNodeId(graph: OntologyGraph, enterpriseId: string, type: string): string {
  const prefix = `${enterpriseId}.${type.replace(/_/g, '-').slice(0, 4)}`;
  const used = new Set(graph.nodes.map((n) => n.id));
  let seq = graph.nodes.filter((n) => n.id.startsWith(`${prefix}.`)).length + 1;
  while (used.has(`${prefix}.${String(seq).padStart(2, '0')}`)) seq++;
  return `${prefix}.${String(seq).padStart(2, '0')}`;
}

/** 依赖整图才能判定的规则（单节点校验时跳过；能力成熟度与举措 ROI 仍按节点判定） */
const GRAPH_RULES = new Set([
  'goal-based-on-assessment',
  'goal-intends-outcome',
  'outcome-supported-by-capability',
  'outcome-measured-by',
  'business-object-materialized',
  'obligation-satisfied',
  'project-belongs-to-initiative',
  'project-builds-solution',
  'project-strengthens-capability',
  'indicator-referenced',
  'depends-on-acyclic',
  'engagement-reachability',
]);
const PHASE_NAMES: Record<string, string> = { pilot: '试点', rollout: '推广', optimize: '优化' };

/** 单节点形状校验：类型、属性、成熟度 / ROI 数值；不触发依赖整图的规则 */
export function nodeProblems(schema: OntologySchema, node: OntologyNode): OntologyIssue[] {
  return validateGraph({ schema, nodes: [node], edges: [] }).filter((i) => i.nodeId === node.id && !(i.rule && GRAPH_RULES.has(i.rule)));
}

/** 单条边的校验：关系类型与端点类型（端点自身的图级规则不在此处判断） */
export function edgeProblems(schema: OntologySchema, from: OntologyNode, to: OntologyNode, type: string): OntologyIssue[] {
  return validateGraph({ schema, nodes: [from, to], edges: [{ fromId: from.id, toId: to.id, type: type as OntologyEdge['type'] }] }).filter((i) => i.edgeId);
}

/** 删除节点的前置判断：项目自动同步的节点、被项目绑定为咨询项目节点的不可删（返回原因）；可删返回 null */
export function nodeDeletionBlocker(node: OntologyNode, boundProject: { name: string } | null): string | null {
  const attrs = node.attrs ?? {};
  if (['platformProjectId', 'platformAssessmentId', 'platformArtifactId'].some((k) => typeof attrs[k] === 'string')) {
    return '该节点由咨询项目自动同步，请在对应项目中删除';
  }
  if (boundProject) return `节点被项目「${boundProject.name}」引用，请先在项目中解除绑定`;
  return null;
}

function shortId(id: string): string {
  return id.split('.').pop() ?? id;
}

function levelText(schema: OntologySchema, m: MaturityAssessment): string {
  const model = schema.maturityModels.find((x) => x.key === m.model);
  const name = (lv: number) => model?.levels.find((l) => l.level === lv)?.name ?? `L${lv}`;
  return `${name(m.current)}${m.target ? `→${name(m.target)}` : ''}`;
}

/** 把企业图渲染为系统提示词片段：目标与成效、评估优先级、能力缺口、成熟度、方案要素、举措与 ROI */
export function buildEnterpriseContext(eg: EnterpriseGraph, maxChars = 3600): string {
  const { schema, graph, index, enterprise } = eg;
  const byType = (t: string) => graph.nodes.filter((n) => n.type === t);
  /** 沿某类关系到达的节点 */
  const targets = (id: string, type: OntologyEdge['type']) => outgoing(index, id, type);
  const lines: string[] = [
    `# 企业转型图（本体 ${schema.ontologyId} v${schema.version}）`,
    `- 企业：${enterprise.name}（${enterprise.industry}）`,
    `- 图规模：${byType('goal').length} 项目标、${byType('outcome').length} 项成效、${byType('assessment').length} 项评估、${byType('capability').length} 项能力、${byType('initiative').length} 项举措、${byType('project').length} 个项目`,
  ];
  const profile = enterprise.profile as Record<string, unknown>;
  for (const key of ['startingPoint', 'maturityHypothesis']) {
    if (typeof profile[key] === 'string') lines.push(`- ${key === 'startingPoint' ? '转型起点判断' : '成熟度假设'}：${profile[key]}`);
  }

  lines.push('', '## 战略目标 → 价值成效（滞后指标）');
  const outcomeLine = (o: OntologyNode) => {
    const indicators = targets(o.id, 'measured_by').map((n) => n.name);
    return `- ${o.name}${indicators.length ? `（指标：${indicators.join('、')}）` : ''}`;
  };
  for (const goal of byType('goal').filter((n) => n.enterpriseId)) {
    const outcomes = targets(goal.id, 'intends');
    lines.push(`- ${goal.name} → ${outcomes.map((o) => o.name).join('、') || '（未挂接成效）'}`);
  }
  for (const o of byType('outcome').filter((n) => n.enterpriseId)) lines.push(outcomeLine(o));

  const matrix = priorityMatrix(index).filter((p) => p.assessment.enterpriseId);
  lines.push('', `## 评估优先级（成效影响 × 解决难度，共 ${matrix.length} 项，列出前 10）`);
  for (const p of matrix.slice(0, 10)) {
    const caps = targets(p.assessment.id, 'identifies_gap').map((c) => `${c.name}${c.maturity ? `（${levelText(schema, c.maturity)}）` : ''}`);
    lines.push(`- ${shortId(p.assessment.id)} ${p.assessment.name}｜影响 ${p.impact} 项成效｜难度 ${p.difficulty}｜${p.quadrant}${caps.length ? `｜需补齐能力：${caps.join('、')}` : ''}`);
  }

  const gaps = byType('capability')
    .filter((c) => c.maturity && (c.maturity.target ?? 0) > c.maturity.current)
    .sort((a, b) => (b.maturity!.target! - b.maturity!.current) - (a.maturity!.target! - a.maturity!.current));
  lines.push('', `## 能力成熟度缺口（现状→目标，共 ${gaps.length} 项，列出前 12）`);
  for (const c of gaps.slice(0, 12)) lines.push(`- ${c.attrs?.l1 ? `[${c.attrs.l1}] ` : ''}${c.name} ${levelText(schema, c.maturity!)}`);

  const primary = primaryMaturityModel(schema);
  if (primary) {
    lines.push('', `## 主成熟度模型：${primary.name}（现状→目标）`);
    for (const d of primary.dimensions ?? []) {
      const assessed = byType('capability').filter((n) => n.maturity?.model === primary.key && n.maturity.dimension === d.key);
      if (assessed.length) lines.push(`- ${d.name}：${assessed.map((n) => `${n.name} ${levelText(schema, n.maturity!)}`).join('；')}`);
    }
  }

  const solutionTypes: [string, string][] = [
    ['application', '应用'],
    ['process', '流程'],
    ['data', '数据'],
    ['policy', '治理机制'],
    ['organization_unit', '组织单元'],
  ];
  const own = (t: string) => byType(t).filter((n) => n.enterpriseId);
  lines.push('', `## 方案要素（${solutionTypes.map(([t, label]) => `${own(t).length} 项${label}`).join('、')}）`);
  for (const [t, label] of solutionTypes) {
    const items = own(t);
    if (items.length) lines.push(`- ${label}：${items.slice(0, 12).map((n) => n.name).join('、')}${items.length > 12 ? '…' : ''}`);
  }

  const initiatives = byType('initiative').filter((n) => n.enterpriseId);
  const summary = summarizeRoi(initiatives.filter((n) => n.roi).map((n) => ({ roi: n.roi! })));
  lines.push('', `## 举措与 ROI（${initiatives.length} 项；组合投入 ${Math.round(summary.investment)} 万元，NPV ${Math.round(summary.npv)} 万元${summary.paybackYear ? `，回收期 ${summary.paybackYear} 年` : ''}）`);
  for (const n of initiatives) {
    const r = n.roi ? evaluateRoi(n.roi) : null;
    const benefits = n.roi?.benefits.map((b) => `${BENEFIT_CATEGORY_NAMES[b.category]} ${Math.round(b.annual * b.attribution * (b.probability ?? 1))}`).join(' + ');
    const phase = PHASE_NAMES[String(n.attrs?.phase ?? '')] ?? '';
    lines.push(`- ${n.name}${phase ? `（${phase}）` : ''}${r ? `：投入 ${n.roi!.investment}，年净收益 ${Math.round(r.annualNet)}，NPV ${Math.round(r.npv)}${r.paybackYear ? `，回收期 ${r.paybackYear} 年` : ''}` : ''}${benefits ? `｜收益：${benefits}` : ''}`);
  }

  if (graph.engagements?.length) {
    lines.push('', `## 历史项目复盘（${graph.engagements.length} 次）`);
    for (const e of graph.engagements) lines.push(`- ${e.name}（${e.year ?? ''}）${e.summary ? `：${e.summary}` : ''}`);
  }

  lines.push('', '## 使用约定', '- 回答时引用本图中的评估、能力与成效名称，不要另造一套术语；方案要素按应用、流程、数据、业务对象、治理机制、组织单元描述。', ...(primary ? [`评估维度采用${primary.name}的 ${primary.dimensions!.length} 个维度（${primary.dimensions!.map((d) => d.name).join('、')}），等级为 ${primary.levels.map((l) => l.name).join(' / ')}。`] : []), '- 标注为假设的成熟度与 ROI 数字需在访谈与数据核验后确认。');
  const text = lines.join('\n');
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n…（企业转型图已截断）` : text;
}

/** 项目关联企业时的系统提示词片段（未关联或企业不存在时为 null） */
export async function enterpriseContextForProject(enterpriseId: string | null | undefined): Promise<string | null> {
  if (!enterpriseId) return null;
  try {
    return buildEnterpriseContext(await loadEnterpriseGraph(enterpriseId));
  } catch {
    return null;
  }
}

// 图索引与分析：合并参考图与企业图、索引、优先级矩阵、成效链、互动覆盖、价值视图
import { evaluateRoi } from './roi.js';
import type { OntologyEngagement, OntologyGraph, OntologyNode, OntologySchema, RelationType } from './types.js';

export interface GraphIndex {
  graph: OntologyGraph;
  nodeMap: Map<string, OntologyNode>;
  /** 出边：fromId → 关系类型 → 终点节点 */
  out: Map<string, Partial<Record<RelationType, OntologyNode[]>>>;
  /** 入边：toId → 关系类型 → 起点节点 */
  in: Map<string, Partial<Record<RelationType, OntologyNode[]>>>;
  byType: Map<string, OntologyNode[]>;
}

/** 合并若干张图（参考本体 + 企业实例）为一张带模式的完整图 */
export function mergeGraphs(schema: OntologySchema, ...graphs: Omit<OntologyGraph, 'schema'>[]): OntologyGraph {
  const nodes = graphs.flatMap((g) => g.nodes).map((n) => (n.enterpriseId === undefined ? { ...n, enterpriseId: null } : n));
  const edges = graphs.flatMap((g) => g.edges);
  const engagements = graphs.flatMap((g) => g.engagements ?? []);
  return { schema, nodes, edges, engagements };
}

export function indexGraph(graph: OntologyGraph): GraphIndex {
  const index: GraphIndex = { graph, nodeMap: new Map(), out: new Map(), in: new Map(), byType: new Map() };
  for (const n of graph.nodes) {
    index.nodeMap.set(n.id, n);
    if (!index.byType.has(n.type)) index.byType.set(n.type, []);
    index.byType.get(n.type)!.push(n);
  }
  for (const e of graph.edges) {
    const from = index.nodeMap.get(e.fromId);
    const to = index.nodeMap.get(e.toId);
    if (!from || !to) continue;
    push(index.out, e.fromId, e.type, to);
    push(index.in, e.toId, e.type, from);
  }
  return index;
}

function push(map: GraphIndex['out'], id: string, type: RelationType, node: OntologyNode): void {
  let bucket = map.get(id);
  if (!bucket) {
    bucket = {};
    map.set(id, bucket);
  }
  if (!bucket[type]) bucket[type] = [];
  bucket[type]!.push(node);
}

export function outgoing(index: GraphIndex, fromId: string, type: RelationType): OntologyNode[] {
  return index.out.get(fromId)?.[type] ?? [];
}

export function incoming(index: GraphIndex, toId: string, type: RelationType): OntologyNode[] {
  return index.in.get(toId)?.[type] ?? [];
}

export function nodesOfType(index: GraphIndex, type: string): OntologyNode[] {
  return index.byType.get(type) ?? [];
}

export interface PriorityEntry {
  assessment: OntologyNode;
  /** 影响面：评估影响的成效数 */
  impact: number;
  /** 难度：需补齐的能力数量（0–5 评分，数量越多越难） */
  difficulty: number;
  /** 所属档位：速赢 / 重点攻关 / 顺手做 / 暂缓 */
  quadrant: string;
  /** 评估指出的能力差距（identifies_gap） */
  capabilities: OntologyNode[];
  /** 评估影响的成效（affects → outcome） */
  outcomes: OntologyNode[];
  /** 已回应这条评估的举措：评估直接影响的举措，或旗下项目「强化」了差距能力的举措 */
  responses: OntologyNode[];
  /** 回应这条评估的咨询项目（engagement addresses）；平台创建的项目节点带 platformProjectId */
  engagements: OntologyNode[];
}

/** 优先级矩阵：按影响面与难度把评估分到四档，并带上它影响的成效、指出的差距与已有的回应 */
export function priorityMatrix(index: GraphIndex): PriorityEntry[] {
  const entries: PriorityEntry[] = [];
  for (const assessment of nodesOfType(index, 'assessment')) {
    const capabilities = outgoing(index, assessment.id, 'identifies_gap');
    const affects = outgoing(index, assessment.id, 'affects');
    // 影响的成效 = 评估直接影响的成效 ∪ 差距能力所支撑的成效（能力有差距，支撑的成效就受影响）
    const outcomeIds = new Set(affects.filter((n) => n.type === 'outcome').map((n) => n.id));
    for (const c of capabilities) for (const o of outgoing(index, c.id, 'supports')) if (o.type === 'outcome') outcomeIds.add(o.id);
    const outcomes = [...outcomeIds].map((id) => index.nodeMap.get(id)).filter((n): n is OntologyNode => !!n);
    const impact = outcomes.length;
    const difficulty = Math.min(5, capabilities.length);
    // 举措回应：评估直接影响的举措 ∪ 旗下项目「强化」了差距能力的举措
    const gapIds = new Set(capabilities.map((c) => c.id));
    const projectIds = new Set(index.graph.edges.filter((e) => e.type === 'strengthens' && gapIds.has(e.toId)).map((e) => e.fromId));
    const initiativeIds = new Set(affects.filter((n) => n.type === 'initiative').map((n) => n.id));
    for (const e of index.graph.edges) if (e.type === 'decomposes' && projectIds.has(e.toId)) initiativeIds.add(e.fromId);
    const responses = [...initiativeIds].map((id) => index.nodeMap.get(id)).filter((n): n is OntologyNode => !!n);
    const engagements = incoming(index, assessment.id, 'addresses').filter((n) => n.type === 'engagement');
    entries.push({ assessment, impact, difficulty, quadrant: quadrant(impact, difficulty), capabilities, outcomes, responses, engagements });
  }
  return entries.sort((a, b) => b.impact - a.impact || b.difficulty - a.difficulty);
}

function quadrant(impact: number, difficulty: number): string {
  const highImpact = impact >= 2;
  const hard = difficulty >= 3;
  if (highImpact && !hard) return '速赢';
  if (highImpact && hard) return '重点攻关';
  if (!highImpact && !hard) return '顺手做';
  return '暂缓';
}

export interface OutcomeChain {
  outcome: OntologyNode;
  goals: OntologyNode[];
  indicators: OntologyNode[];
  assessments: OntologyNode[];
  capabilities: OntologyNode[];
  initiatives: OntologyNode[];
}

/** 每个价值成效的追溯链：目标 → 成效 ← 能力 ← 评估 / 指标 / 举措 */
export function outcomeChains(index: GraphIndex): OutcomeChain[] {
  return nodesOfType(index, 'outcome').map((outcome) => ({
    outcome,
    goals: incoming(index, outcome.id, 'intends'),
    indicators: outgoing(index, outcome.id, 'measured_by'),
    assessments: incoming(index, outcome.id, 'affects'),
    capabilities: incoming(index, outcome.id, 'supports'),
    initiatives: incoming(index, outcome.id, 'contributes_to'),
  }));
}

export interface CoverageItem {
  id: string;
  name: string;
  type: string;
  covered: boolean;
  /** 覆盖它的规划举措 */
  by: string[];
}

export interface EngagementCoverage {
  diagnosis: CoverageItem[];
  /** 0–1 */
  coverage: number;
}

/** 互动覆盖：诊断范围中的每个节点是否被规划举措下的项目覆盖 */
export function engagementCoverage(index: GraphIndex, engagement: OntologyEngagement): EngagementCoverage {
  const projectsByInitiative = new Map<string, OntologyNode[]>();
  for (const id of engagement.planning) projectsByInitiative.set(id, outgoing(index, id, 'decomposes'));
  const projectIds = new Set([...projectsByInitiative.values()].flat().map((p) => p.id));
  const built = new Set<string>();
  const strengthened = new Set<string>();
  for (const e of index.graph.edges) {
    if (!projectIds.has(e.fromId)) continue;
    if (e.type === 'builds') built.add(e.toId);
    if (e.type === 'strengthens') strengthened.add(e.toId);
  }
  const covers = (id: string): string[] => {
    const initiatives: string[] = [];
    for (const [initiativeId, projects] of projectsByInitiative) {
      const pids = new Set(projects.map((p) => p.id));
      const hit = index.graph.edges.some((e) => pids.has(e.fromId) && (e.type === 'builds' || e.type === 'strengthens') && e.toId === id);
      if (hit) initiatives.push(index.nodeMap.get(initiativeId)?.name ?? initiativeId);
    }
    return initiatives;
  };
  const diagnosis = engagement.diagnosis.map((id) => {
    const node = index.nodeMap.get(id);
    let covered = covers(id).length > 0;
    if (node && !covered) {
      switch (node.type) {
        case 'assessment': {
          const targets = [...outgoing(index, id, 'identifies_gap'), ...outgoing(index, id, 'affects')];
          covered = targets.some((t) => strengthened.has(t.id) || built.has(t.id));
          break;
        }
        case 'capability': {
          const deps = outgoing(index, id, 'depends_on');
          covered = deps.some((d) => built.has(d.id) || strengthened.has(d.id));
          break;
        }
        case 'application': {
          const dependents = incoming(index, id, 'depends_on').filter((n) => n.type === 'capability');
          covered = dependents.some((c) => strengthened.has(c.id));
          break;
        }
        case 'process': {
          const caps = incoming(index, id, 'realized_by');
          covered = caps.some((c) => strengthened.has(c.id));
          break;
        }
        case 'business_object': {
          const data = outgoing(index, id, 'materialized_as');
          const users = incoming(index, id, 'uses_object').filter((n) => n.type === 'capability');
          covered = data.some((d) => built.has(d.id)) || users.some((c) => strengthened.has(c.id));
          break;
        }
        case 'value_stream':
        case 'scenario': {
          const caps = outgoing(index, id, node.type === 'value_stream' ? 'includes_capability' : 'uses_capability');
          covered = caps.some((c) => strengthened.has(c.id));
          break;
        }
        default:
          break;
      }
    }
    return { id, name: node?.name ?? id, type: node?.type ?? '?', covered, by: covers(id) };
  });
  const coveredCount = diagnosis.filter((d) => d.covered).length;
  return { diagnosis, coverage: diagnosis.length ? coveredCount / diagnosis.length : 1 };
}

export interface ValueDeliverable {
  node: OntologyNode;
  /** 绑定为该交付物实例的 Artifact 数（由调用方传入，纯图计算时为 0） */
  artifacts: number;
}
export interface ValueProject {
  node: OntologyNode;
  deliverables: ValueDeliverable[];
}
export interface ValueInitiative {
  node: OntologyNode;
  /** ROI 模型算出的 NPV（万元），没有模型时为 null */
  npv: number | null;
  projects: ValueProject[];
}
export interface ValueRow {
  outcome: OntologyNode;
  goals: OntologyNode[];
  indicators: OntologyNode[];
  capabilities: OntologyNode[];
  initiatives: ValueInitiative[];
  /** 至少有一项举措贡献该成效 */
  addressed: boolean;
  deliverables: ValueDeliverable[];
}
export interface ValueSummary {
  outcomes: number;
  addressed: number;
  initiatives: number;
  projects: number;
  deliverables: number;
  /** 已有 Artifact 的交付物数 */
  delivered: number;
}
export interface ValueView {
  rows: ValueRow[];
  summary: ValueSummary;
}

/**
 * 价值视图：每项成效的 目标 → 成效 ← 举措（NPV）→ 项目 → 交付物（已生成的 Artifact 数）
 * artifactCount：deliverable 节点 id → 绑定的 Artifact 数（可选，用于标记「未交付」）
 */
export function valueView(index: GraphIndex, artifactCount: Record<string, number> = {}): ValueView {
  const rows = nodesOfType(index, 'outcome')
    .map((outcome): ValueRow => {
      const initiatives = incoming(index, outcome.id, 'contributes_to').map((node): ValueInitiative => ({
        node,
        npv: node.roi ? evaluateRoi(node.roi).npv : null,
        projects: outgoing(index, node.id, 'decomposes').map((p): ValueProject => ({
          node: p,
          deliverables: outgoing(index, p.id, 'delivers').map((d): ValueDeliverable => ({ node: d, artifacts: artifactCount[d.id] ?? 0 })),
        })),
      }));
      const deliverables = initiatives.flatMap((i) => i.projects.flatMap((p) => p.deliverables));
      return {
        outcome,
        goals: incoming(index, outcome.id, 'intends'),
        indicators: outgoing(index, outcome.id, 'measured_by'),
        capabilities: incoming(index, outcome.id, 'supports'),
        initiatives,
        addressed: initiatives.length > 0,
        deliverables,
      };
    })
    .sort((a, b) => Number(a.addressed) - Number(b.addressed) || a.outcome.name.localeCompare(b.outcome.name, 'zh-CN'));
  const ids = (pick: (r: ValueRow) => { node: OntologyNode }[]) => new Set(rows.flatMap(pick).map((i) => i.node.id));
  const summary: ValueSummary = {
    outcomes: rows.length,
    addressed: rows.filter((r) => r.addressed).length,
    initiatives: ids((r) => r.initiatives).size,
    projects: ids((r) => r.initiatives.flatMap((i) => i.projects)).size,
    deliverables: ids((r) => r.deliverables).size,
    delivered: ids((r) => r.deliverables.filter((d) => d.artifacts > 0)).size,
  };
  return { rows, summary };
}

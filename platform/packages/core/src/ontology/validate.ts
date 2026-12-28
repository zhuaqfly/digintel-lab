// 图校验：类型 / 属性 / 关系端点 / 结构基数 / 业务规则，输出带规则 id 的问题列表（约束违反均为错误）
import { engagementCoverage, indexGraph } from './graph.js';
import { roiProblems } from './schema.js';
import {
  ENGAGEMENT_DIAGNOSIS_TYPES,
  type OntologyEngagement,
  type OntologyGraph,
  type OntologyIssue,
  type OntologyNode,
  type OntologySchema,
  type PropertyDef,
  type RelationType,
} from './types.js';

/** 已启用的规则 id（按 id 去重，便于关闭某条规则时同时跳过对应基数检查） */
export function enabledRuleIds(schema: OntologySchema): Set<string> {
  return new Set(schema.rules.filter((r) => r.enabled).map((r) => r.id));
}

/** 关系的精确起止组合：有 pairs 时按 pairs，否则按 from × to 展开 */
export function relationPairs(rt: OntologySchema['relationTypes'][number]): { from: string; to: string }[] {
  if (rt.pairs?.length) return rt.pairs;
  return rt.from.flatMap((from) => rt.to.map((to) => ({ from, to })));
}

/** 按节点类型定义校验 attrs：必填、类型、枚举 */
export function propertyIssues(node: OntologyNode, def: OntologySchema['nodeTypes'][number] | undefined, ruleId = 'node-properties'): OntologyIssue[] {
  if (!def) return [];
  const attrs = node.attrs ?? {};
  const issues: OntologyIssue[] = [];
  const base = { code: 'ONTOLOGY_TYPE' as const, severity: 'error' as const, nodeId: node.id, rule: ruleId };
  for (const p of def.properties) {
    const v = attrs[p.name];
    const label = `${def.name}「${node.name}」${p.label ?? p.name}`;
    if (v === undefined || v === null || v === '') {
      if (p.required) issues.push({ ...base, message: `${label}：必填` });
      continue;
    }
    if (p.multiple) {
      if (!Array.isArray(v)) {
        issues.push({ ...base, message: `${label}：要求多值列表` });
        continue;
      }
      for (const item of v) {
        const itemIssue = scalarIssue(item, p, label);
        if (itemIssue) issues.push({ ...base, message: itemIssue });
      }
      continue;
    }
    const msg = scalarIssue(v, p, label);
    if (msg) issues.push({ ...base, message: msg });
  }
  return issues;
}

function scalarIssue(v: unknown, p: Pick<PropertyDef, 'datatype' | 'enum' | 'enumLabels'>, label: string): string | null {
  switch (p.datatype) {
    case 'string':
      return typeof v === 'string' ? null : `${label}：要求文本`;
    case 'number':
      return typeof v === 'number' && Number.isFinite(v) ? null : `${label}：要求数字`;
    case 'boolean':
      return typeof v === 'boolean' ? null : `${label}：要求是 / 否`;
    case 'enum': {
      const names = (p.enum ?? []).map((e) => p.enumLabels?.[e] ?? e).join(' | ');
      return typeof v === 'string' && (p.enum ?? []).includes(v) ? null : `${label}：须为 ${names}`;
    }
    case 'ref':
      return typeof v === 'string' ? null : `${label}：要求节点 id`;
    case 'date':
      return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? null : `${label}：要求日期（YYYY-MM-DD）`;
    default:
      return null;
  }
}

export interface ValidateOptions {
  /** 关闭规则检查（仅做结构校验） */
  skipRules?: boolean;
}

/** 校验整张图：节点类型与属性、关系端点、结构基数、业务规则 */
export function validateGraph(graph: OntologyGraph, options: ValidateOptions = {}): OntologyIssue[] {
  const issues: OntologyIssue[] = [];
  const { schema } = graph;
  const typeMap = new Map(schema.nodeTypes.map((t) => [t.key, t]));
  const relMap = new Map(schema.relationTypes.map((r) => [r.key, r]));
  const models = new Map(schema.maturityModels.map((m) => [m.key, m]));
  const enabled = enabledRuleIds(schema);
  const ruleSeverity = new Map(schema.rules.map((r) => [r.id, r.severity]));
  const issue = (rule: string, message: string, extra: Partial<OntologyIssue> = {}) => {
    if (options.skipRules && enabled.has(rule)) return;
    issues.push({ code: 'ONTOLOGY_RULE', message, severity: ruleSeverity.get(rule) ?? 'error', rule, ...extra });
  };
  const typeIssue = (message: string, extra: Partial<OntologyIssue> = {}) => issues.push({ code: 'ONTOLOGY_TYPE', message, severity: 'error', ...extra });

  const ids = new Set<string>();
  for (const node of graph.nodes) {
    if (ids.has(node.id)) typeIssue(`节点 id 重复：${node.id}`, { nodeId: node.id });
    ids.add(node.id);
    const def = typeMap.get(node.type);
    if (!def) {
      typeIssue(`节点 ${node.id} 的类型 ${node.type} 未在模式中定义`, { nodeId: node.id });
      continue;
    }
    issues.push(...propertyIssues(node, def));

    if (node.maturity) {
      const model = models.get(node.maturity.model);
      const maturityIssue = (rule: string, message: string) => issues.push({ code: 'ONTOLOGY_TYPE', message, severity: 'error', rule, nodeId: node.id });
      if (!model) maturityIssue('maturity-model', `「${node.name}」引用的成熟度模型 ${node.maturity.model} 未定义`);
      else {
        if (node.maturity.current < 1 || node.maturity.current > model.levels.length) maturityIssue('maturity-level', `「${node.name}」当前等级 ${node.maturity.current} 超出 ${model.name} 的 1–${model.levels.length}`);
        if (node.maturity.target !== undefined && (node.maturity.target < 1 || node.maturity.target > model.levels.length)) maturityIssue('maturity-level', `「${node.name}」目标等级 ${node.maturity.target} 超出 1–${model.levels.length}`);
        else if (node.maturity.target !== undefined && node.maturity.target < node.maturity.current) maturityIssue('maturity-level', `「${node.name}」目标等级 ${node.maturity.target} 低于当前等级 ${node.maturity.current}`);
        if (model.dimensions?.length && !node.maturity.dimension) maturityIssue('maturity-dimension', `「${node.name}」使用 ${model.name} 时必须指定 dimension`);
        if (node.maturity.dimension && model.dimensions && !model.dimensions.some((d) => d.key === node.maturity!.dimension)) maturityIssue('maturity-dimension', `「${node.name}」的 dimension ${node.maturity.dimension} 不在 ${model.name} 的维度中`);
        if (model.appliesTo && !model.appliesTo.includes(node.type)) maturityIssue('maturity-applies-to', `「${node.name}」的类型 ${node.type} 不适用成熟度模型 ${model.key}`);
      }
    }
    if (def.key === 'capability' && !node.maturity) issues.push({ code: 'ONTOLOGY_TYPE', message: `业务能力「${node.name}」必须有成熟度评估`, severity: 'error', rule: 'capability-maturity', nodeId: node.id });
    if (node.roi) {
      const problems = roiProblems(node.roi);
      if (problems.length) issue('initiative-roi', `「${node.name}」ROI 不完整：${problems.join('；')}`, { nodeId: node.id });
    } else if (def.key === 'initiative') issue('initiative-roi', `举措「${node.name}」缺少 ROI 模型`, { nodeId: node.id });
  }

  for (const edge of graph.edges) {
    if (!ids.has(edge.fromId) || !ids.has(edge.toId)) {
      issues.push({ code: 'ONTOLOGY_REF', message: `边 ${edge.fromId} → ${edge.toId} 引用了不存在的节点`, severity: 'error', edgeId: edgeKey(edge) });
      continue;
    }
    const rt = relMap.get(edge.type);
    if (!rt) {
      issues.push({ code: 'ONTOLOGY_TYPE', message: `关系类型 ${edge.type} 未定义（${edge.fromId} → ${edge.toId}）`, severity: 'error', edgeId: edgeKey(edge) });
      continue;
    }
    const fromType = graph.nodes.find((n) => n.id === edge.fromId)?.type ?? '';
    const toType = graph.nodes.find((n) => n.id === edge.toId)?.type ?? '';
    const ok = relationPairs(rt).some((p) => p.from === fromType && p.to === toType);
    if (!ok) {
      const pairs = relationPairs(rt).map((p) => `${p.from} → ${p.to}`).join('，');
      issues.push({ code: 'ONTOLOGY_TYPE', message: `${rt.name}（${edge.type}）不允许 ${fromType} → ${toType}（${edge.fromId} → ${edge.toId}）；允许：${pairs}`, severity: 'error', edgeId: edgeKey(edge) });
    }
  }

  // 结构基数：按关系的 cardinality 对起点 / 终点类型节点计数
  if (!options.skipRules) {
    const nodesByType = new Map<string, OntologyNode[]>();
    for (const n of graph.nodes) {
      if (!nodesByType.has(n.type)) nodesByType.set(n.type, []);
      nodesByType.get(n.type)!.push(n);
    }
    for (const rt of schema.relationTypes) {
      for (const c of rt.cardinality ?? []) {
        if (c.source === 'none' || (c.ruleId && !enabled.has(c.ruleId))) continue;
        const rule = c.ruleId ?? `${rt.key}-cardinality`;
        const endTypes = c.source === 'from' ? [...new Set(relationPairs(rt).map((p) => p.from))] : [...new Set(relationPairs(rt).map((p) => p.to))];
        for (const t of endTypes) {
          for (const n of nodesByType.get(t) ?? []) {
            const count = graph.edges.filter((e) => e.type === rt.key && (c.source === 'from' ? e.fromId === n.id : e.toId === n.id)).length;
            const tooFew = c.min !== undefined && count < c.min;
            const tooMany = c.max !== undefined && count > c.max;
            if (tooFew || tooMany) {
              const range = c.min !== undefined && c.max !== undefined && c.min !== c.max ? `${c.min}–${c.max} 条` : c.max !== undefined ? `至多 ${c.max} 条` : `至少 ${c.min} 条`;
              const dir = c.source === 'from' ? '出边' : '入边';
              issue(rule, `${t}「${n.name}」的 ${rt.name}（${rt.key}）${dir}要求 ${range}，实际 ${count} 条`, { nodeId: n.id });
            }
          }
        }
      }
    }

    // 指标必须被引用：被成效度量，或直接度量能力 / 举措
    if (enabled.has('indicator-referenced')) {
      for (const n of nodesByType.get('indicator') ?? []) {
        const used = graph.edges.some((e) => (e.type === 'measured_by' && e.toId === n.id) || (e.type === 'measures' && e.fromId === n.id));
        if (!used) issue('indicator-referenced', `指标「${n.name}」没有被任何成效度量，也没有度量能力或举措`, { nodeId: n.id });
      }
    }
    // 依赖无环
    if (enabled.has('depends-on-acyclic')) {
      const cycle = findCycle(graph.nodes, graph.edges, ['depends_on']);
      if (cycle) issues.push({ code: 'ONTOLOGY_CYCLE', message: `依赖关系成环：${cycle.join(' → ')}`, severity: 'error', rule: 'depends-on-acyclic', nodeId: cycle[0] });
    }
  }
  return issues;
}

export function edgeKey(edge: { fromId: string; toId: string; type: string }): string {
  return `${edge.fromId}->${edge.toId}:${edge.type}`;
}

/** 在指定关系类型构成的子图中找环，返回环上的节点 id（无环返回 null） */
export function findCycle(nodes: { id: string; type: string }[], edges: { fromId: string; toId: string; type?: string }[], types: RelationType[]): string[] | null {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (!e.type || !types.includes(e.type as RelationType)) continue;
    if (!adj.has(e.fromId)) adj.set(e.fromId, []);
    adj.get(e.fromId)!.push(e.toId);
  }
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const visit = (id: string): string[] | null => {
    state.set(id, 1);
    stack.push(id);
    for (const next of adj.get(id) ?? []) {
      if (state.get(next) === 1) {
        const start = stack.indexOf(next);
        return [...stack.slice(start), next];
      }
      if (!state.has(next)) {
        const found = visit(next);
        if (found) return found;
      }
    }
    stack.pop();
    state.set(id, 2);
    return null;
  };
  for (const n of nodes) if (!state.has(n.id)) {
    const found = visit(n.id);
    if (found) return found;
  }
  return null;
}

/** 校验互动（咨询项目）：诊断 / 规划范围引用的节点类型，以及诊断节点是否被规划举措覆盖 */
export function validateEngagement(graph: OntologyGraph, engagement: OntologyEngagement): OntologyIssue[] {
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const issues: OntologyIssue[] = [];
  for (const id of engagement.diagnosis) {
    const n = nodeMap.get(id);
    if (!n) issues.push({ code: 'ONTOLOGY_REF', severity: 'error', message: `互动「${engagement.name}」诊断范围引用了不存在的节点 ${id}`, nodeId: id });
    else if (!(ENGAGEMENT_DIAGNOSIS_TYPES as readonly string[]).includes(n.type)) issues.push({ code: 'ONTOLOGY_TYPE', severity: 'error', message: `互动「${engagement.name}」诊断范围只能覆盖评估 / 能力 / 价值流 / 场景 / 业务对象 / 数据 / 应用 / 流程 / 治理机制 / 组织单元，${id} 是 ${n.type}`, nodeId: id });
  }
  for (const id of engagement.planning) {
    const n = nodeMap.get(id);
    if (!n) issues.push({ code: 'ONTOLOGY_REF', severity: 'error', message: `互动「${engagement.name}」规划范围引用了不存在的节点 ${id}`, nodeId: id });
    else if (n.type !== 'initiative') issues.push({ code: 'ONTOLOGY_TYPE', severity: 'error', message: `互动「${engagement.name}」规划范围只能是举措，${id} 是 ${n.type}`, nodeId: id });
  }
  if (engagement.nodeId) {
    const n = nodeMap.get(engagement.nodeId);
    if (!n) issues.push({ code: 'ONTOLOGY_REF', severity: 'error', message: `互动「${engagement.name}」归属的咨询项目节点不存在：${engagement.nodeId}`, nodeId: engagement.nodeId });
    else if (n.type !== 'engagement') issues.push({ code: 'ONTOLOGY_TYPE', severity: 'error', message: `互动「${engagement.name}」只能归属咨询项目节点，${engagement.nodeId} 是 ${n.type}`, nodeId: engagement.nodeId });
  }
  if (issues.length) return issues;
  const coverage = engagementCoverage(indexGraph(graph), engagement);
  for (const item of coverage.diagnosis) {
    if (!item.covered) issues.push({ code: 'ONTOLOGY_RULE', severity: 'error', rule: 'engagement-reachability', message: `互动「${engagement.name}」：诊断节点「${item.name}」没有被规划举措下的项目覆盖`, nodeId: item.id });
  }
  return issues;
}

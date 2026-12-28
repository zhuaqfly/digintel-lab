// 本体页面共享类型（与 /api/ontology/enterprises/[id] 载荷对应）、请求封装与展示映射
export interface Maturity {
  model: string;
  dimension?: string;
  current: number;
  target?: number;
  evidence?: string;
  note?: string;
}
export interface Benefit {
  category: string;
  description: string;
  annual: number;
  attribution: number;
  probability?: number;
}
export interface Roi {
  investment: number;
  annualCost: number;
  horizonYears: number;
  discountRate?: number;
  benefits: Benefit[];
}
export interface Node {
  id: string;
  enterpriseId: string | null;
  type: string;
  name: string;
  summary?: string;
  status: string;
  sortOrder?: number;
  attrs?: Record<string, unknown>;
  maturity?: Maturity;
  roi?: Roi;
  refs?: string[];
  attachments?: { id: string; name: string; mime: string; size: number; createdAt: string }[];
}
export interface Edge {
  fromId: string;
  toId: string;
  type: string;
}
export interface Engagement {
  id: string;
  name: string;
  year?: number;
  summary?: string;
  diagnosis: string[];
  planning: string[];
}
export interface PropertyDef {
  name: string;
  /** 中文显示名（表单标签 / 对象目录） */
  label: string;
  datatype: string;
  required?: boolean;
  multiple?: boolean;
  enum?: string[];
  /** 枚举值的中文名 */
  enumLabels?: Record<string, string>;
  /** datatype = ref 时指向的对象类型 */
  refType?: string;
  description?: string;
}
export interface NodeTypeDef {
  key: string;
  name: string;
  layer: string;
  archimateRef: string;
  description?: string;
  properties: PropertyDef[];
}
export interface RelationTypeDef {
  key: string;
  name: string;
  inverseName?: string;
  from: string[];
  to: string[];
  /** 转型主线关系（实线）；缺省为治理 / 依赖 / 支撑支线（虚线） */
  spine?: boolean;
  description?: string;
}
export interface MaturityModelDef {
  key: string;
  name: string;
  description?: string;
  /** 模型来源（标准 / 平台模型） */
  source?: string;
  /** 可挂载的对象类型；空表示不限 */
  appliesTo?: string[];
  levels: { level: number; name: string; description?: string }[];
  dimensions?: { key: string; name: string }[];
}
export interface LayerDef {
  key: string;
  name: string;
  description?: string;
}
export interface Schema {
  ontologyId: string;
  version: string;
  name: string;
  description?: string;
  layers: LayerDef[];
  nodeTypes: NodeTypeDef[];
  relationTypes: RelationTypeDef[];
  maturityModels: MaturityModelDef[];
  rules: { id: string; description: string; enabled: boolean; scope?: string }[];
}
export interface Issue {
  code: string;
  message: string;
  severity?: 'error' | 'warning';
  nodeId?: string;
  edgeId?: string;
  rule?: string;
}
export interface Payload {
  enterprise: { id: string; name: string; industry: string; profile: Record<string, unknown> };
  schema: Schema;
  graph: { nodes: Node[]; edges: Edge[]; engagements: Engagement[] };
  issues: Issue[];
  schemaInfo: { ontologyId: string; version: string; name: string };
  views: {
    /** 评估优先级矩阵：影响面（影响的成效数）× 难度（需补齐的能力数） */
    /** 评估 → 行动：每条评估按影响面 × 难度分档，并带上影响的成效、指出的差距与已有的回应（举措 / 咨询项目） */
    matrix: { assessment: Node; impact: number; difficulty: number; quadrant: string; capabilities: Node[]; outcomes: Node[]; responses: Node[]; engagements: Node[] }[];
    /** 每项价值成效的来龙去脉 */
    chains: { outcome: Node; goals: Node[]; indicators: Node[]; assessments: Node[]; capabilities: Node[]; initiatives: Node[] }[];
    /** 互动覆盖：诊断范围内每个节点是否被规划举措下的项目覆盖（coverage 为 0–1 比率） */
    coverage: { engagement: Engagement; diagnosis: { id: string; name: string; type: string; covered: boolean; by: string[] }[]; coverage: number }[];
    roi: { count: number; investment: number; annualBenefit: number; annualNet: number; npv: number; irr: number | null; paybackYear: number | null };
    roiDetails: { id: string; name: string; horizon: string; investment: number; annualCost: number; annualBenefit: number; annualNet: number; npv: number; irr: number | null; paybackYear: number | null; roi: number[] }[];
    /** 价值视图：成效 ← 举措（NPV）→ 项目 → 交付物（已生成的 Artifact 数）；未回应的成效排前 */
    value: {
      rows: { outcome: Node; goals: Node[]; indicators: Node[]; capabilities: Node[]; initiatives: { node: Node; npv: number | null; projects: { node: Node; deliverables: { node: Node; artifacts: number }[] }[] }[]; addressed: boolean; deliverables: { node: Node; artifacts: number }[] }[];
      summary: { outcomes: number; addressed: number; initiatives: number; projects: number; deliverables: number; delivered: number };
    };
  };
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? `请求失败 ${res.status}`);
  return data as T;
}
export const send = (url: string, body: unknown, method = 'POST') => api(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// ── 展示映射 ──────────────────────────────────────────────────────────────────
/** HTML 元素（徽章 / 侧栏）用的 Tailwind 类，覆盖全部 24 种对象 */
export const TYPE_STYLE: Record<string, string> = {
  driver: 'border-amber-300 bg-amber-50 text-amber-900',
  stakeholder: 'border-lime-300 bg-lime-50 text-lime-900',
  assessment: 'border-rose-300 bg-rose-50 text-rose-900',
  principle: 'border-stone-300 bg-stone-100 text-stone-800',
  obligation: 'border-red-300 bg-red-50 text-red-900',
  goal: 'border-purple-300 bg-purple-50 text-purple-900',
  outcome: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  indicator: 'border-slate-300 bg-slate-50 text-slate-700',
  capability: 'border-sky-300 bg-sky-50 text-sky-900',
  value_stream: 'border-cyan-300 bg-cyan-50 text-cyan-900',
  scenario: 'border-pink-300 bg-pink-50 text-pink-900',
  business_object: 'border-violet-300 bg-violet-50 text-violet-900',
  data: 'border-fuchsia-300 bg-fuchsia-50 text-fuchsia-900',
  application: 'border-blue-300 bg-blue-50 text-blue-900',
  technology: 'border-sky-300 bg-sky-50 text-sky-900',
  process: 'border-orange-300 bg-orange-50 text-orange-900',
  organization_unit: 'border-yellow-300 bg-yellow-50 text-yellow-900',
  policy: 'border-zinc-300 bg-zinc-100 text-zinc-800',
  initiative: 'border-indigo-300 bg-indigo-50 text-indigo-900',
  project: 'border-blue-300 bg-blue-50 text-blue-900',
  deliverable: 'border-teal-300 bg-teal-50 text-teal-900',
  method: 'border-slate-300 bg-slate-50 text-slate-700',
  engagement: 'border-slate-400 bg-slate-100 text-slate-800',
  skill: 'border-teal-400 bg-teal-100 text-teal-900',
};
/** SVG 画布用的填充 / 描边 / 文字颜色（与 TYPE_STYLE 同一色系） */
export const TYPE_COLOR: Record<string, { fill: string; stroke: string; text: string }> = {
  driver: { fill: '#FFFBEB', stroke: '#FCD34D', text: '#78350F' },
  stakeholder: { fill: '#F7FEE7', stroke: '#D9F99D', text: '#3F6212' },
  assessment: { fill: '#FFF1F2', stroke: '#FDA4AF', text: '#881337' },
  principle: { fill: '#FAFAF9', stroke: '#D6D3D1', text: '#1C1917' },
  obligation: { fill: '#FEF2F2', stroke: '#FCA5A5', text: '#7F1D1D' },
  goal: { fill: '#FAF5FF', stroke: '#D8B4FE', text: '#6B21A8' },
  outcome: { fill: '#ECFDF5', stroke: '#6EE7B7', text: '#064E3B' },
  indicator: { fill: '#F8FAFC', stroke: '#CBD5E1', text: '#334155' },
  capability: { fill: '#F0F9FF', stroke: '#7DD3FC', text: '#0C4A6E' },
  value_stream: { fill: '#ECFEFF', stroke: '#67E8F9', text: '#155E75' },
  scenario: { fill: '#FDF2F8', stroke: '#F9A8D4', text: '#831843' },
  business_object: { fill: '#F5F3FF', stroke: '#C4B5FD', text: '#4C1D95' },
  data: { fill: '#FDF4FF', stroke: '#F0ABFC', text: '#701A75' },
  application: { fill: '#EFF6FF', stroke: '#93C5FD', text: '#1E3A8A' },
  technology: { fill: '#E0F2FE', stroke: '#38BDF8', text: '#0C4A6E' },
  process: { fill: '#FFF7ED', stroke: '#FDBA74', text: '#7C2D12' },
  organization_unit: { fill: '#FEFCE8', stroke: '#FDE047', text: '#713F12' },
  policy: { fill: '#FAFAFA', stroke: '#D4D4D8', text: '#27272A' },
  initiative: { fill: '#EEF2FF', stroke: '#A5B4FC', text: '#312E81' },
  project: { fill: '#EFF6FF', stroke: '#93C5FD', text: '#1E3A8A' },
  deliverable: { fill: '#F0FDFA', stroke: '#5EEAD4', text: '#134E4A' },
  method: { fill: '#F8FAFC', stroke: '#CBD5E1', text: '#334155' },
  engagement: { fill: '#F1F5F9', stroke: '#94A3B8', text: '#1E293B' },
  skill: { fill: '#CCFBF1', stroke: '#2DD4BF', text: '#134E4A' },
};
/** 评估优先级四象限（与 core priorityMatrix 的 quadrant 文案一致） */
export const QUADRANT: Record<string, { label: string; cls: string; color: string }> = {
  '速赢': { label: '速赢', cls: 'bg-emerald-100 text-emerald-800', color: '#10b981' },
  '重点攻关': { label: '重点攻关', cls: 'bg-blue-100 text-blue-800', color: '#3b82f6' },
  '顺手做': { label: '顺手做', cls: 'bg-slate-100 text-slate-600', color: '#94a3b8' },
  '暂缓': { label: '暂缓', cls: 'bg-amber-100 text-amber-800', color: '#f59e0b' },
};
export const BENEFIT_NAMES: Record<string, string> = { revenue: '收入增加', cost: '成本节约', capital: '资本效率', risk: '风险避免', efficiency: '效率收益' };
export const shortId = (id: string) => id.split('.').pop() ?? id;
export const fmt = (v: number) => Math.round(v).toLocaleString('zh-CN');

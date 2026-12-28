// 转型本体：模式定义、节点 / 边、成熟度与 ROI 的领域类型
// 对应模式：packages/db/seed/ontology/schema.json v0.5.2（六层、二十四对象、三十六种关系）

/** 本体分层（ArchiMate 风格：战略动因在最上，咨询过程在旁路） */
export const ONTOLOGY_LAYERS = ['driver', 'business', 'solution', 'change', 'measurement', 'consulting'] as const;
export type OntologyLayer = (typeof ONTOLOGY_LAYERS)[number];

export type SchemaStatus = 'draft' | 'active' | 'deprecated';

export type IndicatorKind = 'leading' | 'lagging';

export type NodeStatus = 'hypothesis' | 'confirmed';

/** 收益类别：收入增加 / 成本节约 / 资本效率 / 风险避免 / 效率收益 */
export const BENEFIT_CATEGORIES = ['revenue', 'cost', 'capital', 'risk', 'efficiency'] as const;
export type BenefitCategory = (typeof BENEFIT_CATEGORIES)[number];

/** 咨询六阶段：技能的所属阶段与交付物的所属阶段共用同一套枚举 */
export const PHASE_KEYS = ['strategy', 'diagnosis', 'design', 'incubate', 'implement', 'evolve'] as const;
export type Phase = (typeof PHASE_KEYS)[number];
export const PHASE_LABELS: Record<Phase, string> = { strategy: '战略对齐', diagnosis: '诊断', design: '顶层设计', incubate: '孵化试点', implement: '实施', evolve: '演进' };

export const RELATION_TYPES = [
  'concerns',
  'triggers',
  'based_on',
  'identifies_gap',
  'intends',
  'supports',
  'requires',
  'measured_by',
  'includes_capability',
  'uses_capability',
  'uses_object',
  'responsible_for',
  'realized_by',
  'materialized_as',
  'uses_data',
  'supports_process',
  'deployed_on',
  'constrains',
  'decomposes',
  'builds',
  'strengthens',
  'contributes_to',
  'measures',
  'delivers',
  'guides',
  'addresses',
  'applies',
  'produces',
  'proposes',
  'implemented_by',
  'outputs',
  'specifies',
  'satisfies',
  'mitigates',
  'affects',
  'depends_on',
] as const;
export type RelationType = (typeof RELATION_TYPES)[number];

export type PropertyDatatype = 'string' | 'number' | 'boolean' | 'enum' | 'ref' | 'date';

/** SHACL 风格的属性形状 */
export interface PropertyDef {
  name: string;
  /** 中文显示名（表单标签、对象目录） */
  label: string;
  datatype: PropertyDatatype;
  required?: boolean;
  /** 为 true 时值为数组 */
  multiple?: boolean;
  /** datatype = enum 时的取值范围 */
  enum?: string[];
  /** 枚举值的中文显示名 */
  enumLabels?: Record<string, string>;
  /** datatype = ref 时指向的节点类型 */
  refType?: string;
  description?: string;
}

export interface NodeTypeDef {
  key: string;
  name: string;
  layer: OntologyLayer;
  /** 对应的 ArchiMate 概念（如 Business Function / Application Component） */
  archimateRef: string;
  description?: string;
  /** 识别要点：怎样判断一个东西属于这个对象 */
  identification?: string;
  /** 边界：与相近对象的区别 */
  boundary?: string;
  example?: string;
  /** 参考的行业标准与规范 */
  references?: string[];
  properties: PropertyDef[];
}

export interface LayerDef {
  key: OntologyLayer;
  name: string;
  description?: string;
}

/** 允许的起点 → 终点类型组合；缺省时按 from × to 组合 */
export interface RelationPair {
  from: string;
  to: string;
}

/** 结构基数：source = from 时约束每个起点节点的出边数，to 时约束每个终点节点的入边数；违反即错误 */
export interface CardinalityDef {
  source: 'from' | 'to' | 'none';
  min?: number;
  max?: number;
  /** 对应规则表中的规则 id；缺省时按关系自动生成 */
  ruleId?: string;
}

export interface RelationTypeDef {
  key: RelationType;
  name: string;
  /** 反向读法，如「由能力支撑」 */
  inverseName?: string;
  /** 允许的起点节点类型 */
  from: string[];
  /** 允许的终点节点类型 */
  to: string[];
  /** 精确的起止类型组合（如 constrains 的三组来源） */
  pairs?: RelationPair[];
  cardinality?: CardinalityDef[];
  /** 转型主线关系：纵向转型逻辑与横向业务主流程，图中画为实线；缺省为治理 / 依赖 / 支撑类的虚线支线 */
  spine?: boolean;
  description?: string;
}

export interface MaturityLevel {
  level: number;
  name: string;
  description: string;
}

export interface MaturityDimension {
  key: string;
  name: string;
  description?: string;
}

export interface MaturityModel {
  key: string;
  name: string;
  /** 用途说明：评估哪类节点、怎么打分 */
  description?: string;
  source?: string;
  /** 适用的节点类型 */
  appliesTo?: string[];
  levels: MaturityLevel[];
  /** 有维度时（如 DCMM 八域）评估必须指定 dimension */
  dimensions?: MaturityDimension[];
}

export type RuleCategory = 'structural' | 'integrity' | 'compliance' | 'financial' | 'measurement';
export type RuleSeverity = 'error' | 'warning';

export interface RuleDef {
  id: string;
  description: string;
  enabled: boolean;
  category: RuleCategory;
  severity: RuleSeverity;
  /** 作用对象：节点类型或关系 key */
  scope?: string;
  /** 可读的判定表达式 */
  expression?: string;
}

export interface SchemaRevision {
  version: string;
  date?: string;
  description: string;
}

/** 模式定义（存于 OntologySchema.definition） */
export interface OntologySchema {
  ontologyId: string;
  version: string;
  status: SchemaStatus;
  name: string;
  description?: string;
  revisions?: SchemaRevision[];
  layers: LayerDef[];
  nodeTypes: NodeTypeDef[];
  relationTypes: RelationTypeDef[];
  maturityModels: MaturityModel[];
  rules: RuleDef[];
}

/** 节点上的成熟度评估：model + 可选 dimension 定位到模型的评分轴 */
export interface MaturityAssessment {
  model: string;
  dimension?: string;
  /** 当前等级（1–5） */
  current: number;
  /** 目标等级 */
  target?: number;
  evidence?: string;
  note?: string;
}

export interface RoiBenefit {
  category: BenefitCategory;
  description: string;
  /** 年度毛收益（万元） */
  annual: number;
  /** 归因系数 0–1 */
  attribution: number;
  /** 实现概率 0–1（缺省为 1） */
  probability?: number;
}

export interface RoiModel {
  /** 一次性投入（万元） */
  investment: number;
  /** 年运营成本（万元） */
  annualCost: number;
  horizonYears: number;
  /** 折现率（如 0.05）；缺省按 0 */
  discountRate?: number;
  benefits: RoiBenefit[];
}

/** 节点附件元数据：文件本身保存在服务端上传目录（var/uploads/ontology/<节点 id>/），数据库只存这份清单 */
export interface AttachmentMeta {
  id: string;
  name: string;
  mime: string;
  size: number;
  /** 相对上传根目录的存储路径 */
  path: string;
  createdAt: string;
}

export interface OntologyNode {
  /** 全局唯一，如 ref.outcome.toll-integrity / hbjt.cap.toll-audit */
  id: string;
  type: string;
  name: string;
  summary?: string;
  status: NodeStatus;
  sortOrder?: number;
  attrs?: Record<string, unknown>;
  maturity?: MaturityAssessment;
  roi?: RoiModel;
  /** 参考资料：文档 / 报告 / 链接标识，每条一行 */
  refs?: string[];
  attachments?: AttachmentMeta[];
  /** 所属企业；null 表示参考本体 */
  enterpriseId?: string | null;
}

export interface OntologyEdge {
  fromId: string;
  toId: string;
  type: RelationType;
}

/** 一次咨询互动（历史项目复盘或进行中项目）在图上的诊断范围与规划范围 */
export interface OntologyEngagement {
  id?: string;
  /** 归属的咨询项目节点（engagement）id；互动是会话，咨询项目是会话归属的服务 */
  nodeId?: string;
  name: string;
  year?: number;
  summary?: string;
  /** 诊断覆盖的节点：评估 / 能力 / 价值流 / 场景 / 业务对象 / 数据 / 应用 / 流程 / 治理机制 / 组织单元 */
  diagnosis: string[];
  /** 规划产出的举措 */
  planning: string[];
}

export interface OntologyGraph {
  schema: OntologySchema;
  nodes: OntologyNode[];
  edges: OntologyEdge[];
  engagements?: OntologyEngagement[];
}

export const ONTOLOGY_ISSUE_CODES = ['ONTOLOGY_TYPE', 'ONTOLOGY_REF', 'ONTOLOGY_RULE', 'ONTOLOGY_CYCLE'] as const;
export type OntologyIssueCode = (typeof ONTOLOGY_ISSUE_CODES)[number];

export interface OntologyIssue {
  code: OntologyIssueCode;
  message: string;
  /** 缺省为 error；模式中的规则目前全部为 error */
  severity?: 'error' | 'warning';
  nodeId?: string;
  edgeId?: string;
  /** 触发的规则 id */
  rule?: string;
}

export const RELATION_NAMES: Record<RelationType, string> = {
  concerns: '关注驱动力',
  triggers: '触发评估',
  based_on: '基于评估',
  identifies_gap: '指出能力差距',
  intends: '意图达成',
  supports: '支撑成效',
  requires: '要求能力',
  measured_by: '由指标度量',
  includes_capability: '包含能力',
  uses_capability: '使用能力',
  uses_object: '使用业务对象',
  responsible_for: '负责',
  realized_by: '由流程实现',
  materialized_as: '物化为数据',
  uses_data: '使用数据',
  supports_process: '支撑流程',
  deployed_on: '部署于',
  constrains: '约束',
  decomposes: '分解为项目',
  builds: '建设',
  strengthens: '强化能力',
  contributes_to: '贡献成效',
  measures: '度量',
  delivers: '交付',
  guides: '指导',
  addresses: '回应',
  applies: '采用',
  produces: '产出',
  proposes: '规划',
  implemented_by: '实现为',
  outputs: '产出',
  specifies: '定义',
  satisfies: '满足合规要求',
  mitigates: '缓解评估风险',
  affects: '影响',
  depends_on: '依赖于',
};

/** 互动诊断范围允许覆盖的节点类型（评估、业务架构层与 IT 架构层的数据 / 应用） */
export const ENGAGEMENT_DIAGNOSIS_TYPES = ['assessment', 'capability', 'value_stream', 'scenario', 'business_object', 'data', 'application', 'process', 'policy', 'organization_unit'] as const;

export const BENEFIT_CATEGORY_NAMES: Record<BenefitCategory, string> = {
  revenue: '收入增加',
  cost: '成本节约',
  capital: '资本效率',
  risk: '风险避免',
  efficiency: '效率收益',
};

/** 等级序号 → 名称；模型等级数不足 5 时按索引取，越界取最后一级 */
export function maturityLevelName(model: MaturityModel | undefined, level: number): string {
  const n = Math.min(model?.levels.length ?? 0, Math.max(1, Math.round(level)));
  return model?.levels[n - 1]?.name ?? `L${level}`;
}

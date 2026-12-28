// 模式定义与种子文件的结构校验（手写校验器，与 config-loader 同风格：聚合全部问题后返回）
import {
  BENEFIT_CATEGORIES,
  ONTOLOGY_LAYERS,
  PHASE_KEYS,
  PHASE_LABELS,
  RELATION_TYPES,
  type MaturityModel,
  type NodeTypeDef,
  type OntologyEngagement,
  type OntologyGraph,
  type OntologyIssue,
  type OntologyNode,
  type OntologySchema,
  type PropertyDef,
  type RelationTypeDef,
  type RelationType,
  type CardinalityDef,
  type RuleDef,
  type SchemaRevision,
} from './types.js';

type Obj = Record<string, unknown>;
const isRecord = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const describe = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

export interface ParseResult<T> {
  value?: T;
  issues: OntologyIssue[];
}

/** 内置默认模式（与 seed/ontology/schema.json v0.5.2 保持一致；种子缺失某段时回退） */
// 层内对象按因果 / 流向顺序排列（先因后果、先上游后下游、先整体后部分），模型图泳道说明与企业图谱按同一顺序展示
export const DEFAULT_NODE_TYPES: NodeTypeDef[] = [
  // 战略动因层：驱动力 → 干系人关注 → 评估 → 战略目标 → 价值成效 → 原则 / 合规要求
  { key: 'driver', name: '驱动力', layer: 'driver', archimateRef: 'Driver', properties: [{ name: 'kind', label: '变化类型', datatype: 'enum', enum: ['internal', 'external'], enumLabels: { internal: '内部变化', external: '外部变化' }, required: true }, { name: 'direction', label: '影响方向', datatype: 'enum', enum: ['opportunity', 'threat'], enumLabels: { opportunity: '机会', threat: '威胁' }, required: true }, { name: 'source', label: '变化来源', datatype: 'string' }] },
  { key: 'stakeholder', name: '干系人', layer: 'driver', archimateRef: 'Stakeholder', properties: [{ name: 'category', label: '干系人类别', datatype: 'enum', enum: ['internal', 'regulator', 'customer', 'partner', 'public'], enumLabels: { internal: '内部', regulator: '监管机构', customer: '客户', partner: '合作方', public: '公众' }, required: true }, { name: 'concerns', label: '关注点', datatype: 'string', multiple: true }, { name: 'influence', label: '影响力', datatype: 'enum', enum: ['high', 'medium', 'low'], enumLabels: { high: '高', medium: '中', low: '低' } }] },
  { key: 'assessment', name: '评估', layer: 'driver', archimateRef: 'Assessment', properties: [{ name: 'kind', label: '评估类型', datatype: 'enum', enum: ['current-state', 'gap', 'risk', 'opportunity', 'compliance'], enumLabels: { 'current-state': '现状评估', gap: '差距分析', risk: '风险评估', opportunity: '机会分析', compliance: '合规评估' }, required: true }, { name: 'severity', label: '严重程度', datatype: 'enum', enum: ['high', 'medium', 'low'], enumLabels: { high: '高', medium: '中', low: '低' } }, { name: 'owner', label: '责任人', datatype: 'string' }, { name: 'symptom', label: '症状 / 依据', datatype: 'string' }] },
  { key: 'goal', name: '战略目标', layer: 'driver', archimateRef: 'Goal', properties: [{ name: 'timeframe', label: '时间范围', datatype: 'string' }, { name: 'priority', label: '优先级', datatype: 'enum', enum: ['high', 'medium', 'low'], enumLabels: { high: '高', medium: '中', low: '低' } }, { name: 'sponsor', label: '发起人', datatype: 'string' }] },
  { key: 'outcome', name: '价值成效', layer: 'driver', archimateRef: 'Value / Outcome', properties: [{ name: 'valueCategory', label: '价值类别', datatype: 'enum', enum: ['operations', 'product', 'business-model'], enumLabels: { operations: '生产运营优化', product: '产品服务创新', 'business-model': '业态转变' } }, { name: 'benefitCategory', label: '收益类型', datatype: 'enum', enum: ['revenue', 'cost', 'capital', 'risk', 'efficiency'], enumLabels: { revenue: '收入增加', cost: '成本节约', capital: '资本效率', risk: '风险避免', efficiency: '效率收益' } }] },
  { key: 'principle', name: '原则', layer: 'driver', archimateRef: 'Principle', properties: [{ name: 'statement', label: '原则陈述', datatype: 'string', required: true }, { name: 'source', label: '原则来源', datatype: 'string' }] },
  { key: 'obligation', name: '合规要求', layer: 'driver', archimateRef: 'Constraint', properties: [{ name: 'issuer', label: '发布机构', datatype: 'string', required: true }, { name: 'effectiveDate', label: '生效日期', datatype: 'date' }, { name: 'scope', label: '适用范围', datatype: 'string' }] },
  // 业务架构层：能力 → 价值流 → 流程 → 场景 → 业务对象 → 组织单元 → 治理机制（先整体后部分，治理机制挂在组织下）
  { key: 'capability', name: '业务能力', layer: 'business', archimateRef: 'Business Function / Capability', properties: [{ name: 'l1', label: 'L1 能力域', datatype: 'string', required: true }, { name: 'l2', label: 'L2 子能力', datatype: 'string' }, { name: 'owner', label: '能力 Owner', datatype: 'string' }] },
  { key: 'value_stream', name: '价值流', layer: 'business', archimateRef: 'Value Stream', properties: [{ name: 'stages', label: '阶段序列', datatype: 'string', required: true, multiple: true }, { name: 'trigger', label: '触发条件', datatype: 'string' }, { name: 'endCondition', label: '结束条件', datatype: 'string' }] },
  { key: 'process', name: '业务流程', layer: 'business', archimateRef: 'Business Process', properties: [{ name: 'level', label: '流程层级', datatype: 'enum', enum: ['L1', 'L2', 'L3'], enumLabels: { L1: 'L1（一级流程）', L2: 'L2（二级流程）', L3: 'L3（三级流程）' } }, { name: 'automation', label: '自动化程度', datatype: 'enum', enum: ['manual', 'assisted', 'automated'], enumLabels: { manual: '人工', assisted: '人机协同', automated: '自动化' } }] },
  { key: 'scenario', name: '业务场景', layer: 'business', archimateRef: 'Business Service / Use Case', properties: [{ name: 'roles', label: '参与角色', datatype: 'string', multiple: true }, { name: 'context', label: '情境描述', datatype: 'string' }, { name: 'inputs', label: '输入', datatype: 'string', multiple: true }, { name: 'outputs', label: '输出', datatype: 'string', multiple: true }] },
  { key: 'business_object', name: '业务对象', layer: 'business', archimateRef: 'Business Object', properties: [{ name: 'category', label: '对象类别', datatype: 'enum', enum: ['master', 'transaction', 'reference', 'document'], enumLabels: { master: '主数据对象', transaction: '交易对象', reference: '参考对象', document: '单据对象' } }, { name: 'isMaster', label: '是否主数据对象', datatype: 'boolean' }] },
  { key: 'organization_unit', name: '组织单元', layer: 'business', archimateRef: 'Business Actor / Organization', properties: [{ name: 'level', label: '组织层级', datatype: 'enum', enum: ['group', 'segment', 'company', 'department'], enumLabels: { group: '集团', segment: '板块', company: '公司', department: '部门' } }, { name: 'parentId', label: '上级单元', datatype: 'ref', refType: 'organization_unit' }] },
  { key: 'policy', name: '治理机制', layer: 'business', archimateRef: 'Business Process / Control', properties: [{ name: 'kind', label: '机制类型', datatype: 'enum', enum: ['policy', 'mechanism', 'control'], enumLabels: { policy: '政策', mechanism: '机制', control: '控制措施' }, required: true }, { name: 'scope', label: '适用范围', datatype: 'string' }, { name: 'status', label: '生效状态', datatype: 'enum', enum: ['draft', 'active', 'retired'], enumLabels: { draft: '草案', active: '生效', retired: '废止' } }] },
  // IT 架构层：数据资产 → 应用系统 → 技术组件（TOGAF 数据 / 应用 / 技术架构）
  { key: 'data', name: '数据资产', layer: 'solution', archimateRef: 'Data Object', properties: [{ name: 'category', label: '数据类别', datatype: 'enum', enum: ['master', 'business', 'indicator', 'product'], enumLabels: { master: '主数据', business: '业务数据', indicator: '指标数据', product: '数据产品' }, required: true }, { name: 'sourceSystem', label: '来源系统', datatype: 'string' }, { name: 'owner', label: '治理责任人', datatype: 'string' }, { name: 'classification', label: '分类分级', datatype: 'enum', enum: ['general', 'important', 'core'], enumLabels: { general: '一般数据', important: '重要数据', core: '核心数据' } }, { name: 'isPersonal', label: '是否个人信息', datatype: 'boolean' }, { name: 'sharingScope', label: '共享范围', datatype: 'enum', enum: ['internal', 'group', 'external'], enumLabels: { internal: '部门内', group: '集团内', external: '对外' } }] },
  { key: 'application', name: '应用系统', layer: 'solution', archimateRef: 'Application Component', properties: [{ name: 'kind', label: '应用类型', datatype: 'enum', enum: ['system', 'platform', 'model', 'agent'], enumLabels: { system: '系统', platform: '平台', model: '模型', agent: '智能体' }, required: true }, { name: 'aiRisk', label: 'AI 风险等级', datatype: 'enum', enum: ['none', 'low', 'medium', 'high'], enumLabels: { none: '非 AI', low: '低', medium: '中', high: '高' } }, { name: 'generative', label: '是否生成式', datatype: 'boolean' }, { name: 'publicFacing', label: '是否对外服务', datatype: 'boolean' }, { name: 'registration', label: '备案状态', datatype: 'enum', enum: ['not-required', 'pending', 'registered'], enumLabels: { 'not-required': '无需备案', pending: '备案中', registered: '已备案' } }, { name: 'humanReview', label: '是否需要人工复核', datatype: 'boolean' }] },
  { key: 'technology', name: '技术组件', layer: 'solution', archimateRef: 'Technology', properties: [{ name: 'category', label: '技术类别', datatype: 'enum', enum: ['infrastructure', 'cloud', 'middleware', 'network', 'device'], enumLabels: { infrastructure: '基础设施', cloud: '云资源', middleware: '中间件', network: '网络', device: '设备' }, required: true }, { name: 'owner', label: '运维责任团队', datatype: 'string' }] },
  // 变革实施层：举措 → 项目
  { key: 'initiative', name: '举措', layer: 'change', archimateRef: 'Work Package', properties: [{ name: 'phase', label: '转型阶段', datatype: 'enum', enum: ['pilot', 'rollout', 'optimize'], enumLabels: { pilot: '试点', rollout: '推广', optimize: '优化' }, required: true }, { name: 'priority', label: '优先级', datatype: 'enum', enum: ['high', 'medium', 'low'], enumLabels: { high: '高', medium: '中', low: '低' } }, { name: 'status', label: '状态', datatype: 'enum', enum: ['planned', 'ongoing', 'completed'], enumLabels: { planned: '计划中', ongoing: '进行中', completed: '已完成' } }, { name: 'owner', label: '负责人', datatype: 'string' }, { name: 'horizon', label: '时间视野', datatype: 'enum', enum: ['0-6m', '6-18m', '18m+'], enumLabels: { '0-6m': '速赢（0–6 个月）', '6-18m': '中期（6–18 个月）', '18m+': '长期（18 个月以上）' } }, { name: 'changeManagement', label: '变革管理范围', datatype: 'string', multiple: true }] },
  { key: 'project', name: '项目', layer: 'change', archimateRef: 'Work Package / Project', properties: [{ name: 'budget', label: '预算（万元）', datatype: 'number' }, { name: 'startDate', label: '开始日期', datatype: 'date' }, { name: 'endDate', label: '结束日期', datatype: 'date' }, { name: 'phase', label: '所属转型阶段', datatype: 'enum', enum: ['pilot', 'rollout', 'optimize'], enumLabels: { pilot: '试点', rollout: '推广', optimize: '优化' } }, { name: 'status', label: '状态', datatype: 'enum', enum: ['planned', 'ongoing', 'completed'], enumLabels: { planned: '计划中', ongoing: '进行中', completed: '已完成' } }, { name: 'owner', label: '负责人', datatype: 'string' }] },
  // 度量层：指标
  { key: 'indicator', name: '指标', layer: 'measurement', archimateRef: 'Metric / Outcome', properties: [{ name: 'kind', label: '指标类型', datatype: 'enum', enum: ['leading', 'lagging'], enumLabels: { leading: '领先指标', lagging: '滞后指标' }, required: true }, { name: 'unit', label: '计量单位', datatype: 'string' }, { name: 'caliber', label: '统计口径', datatype: 'string' }, { name: 'baseline', label: '基线值', datatype: 'string' }, { name: 'target', label: '目标值', datatype: 'string' }, { name: 'current', label: '当前值', datatype: 'string' }] },
  // 咨询过程层：咨询项目 → 方法 → 技能 → 交付物（项目采用方法、方法实现为技能、技能产出交付物、交付物定义企业对象）
  { key: 'engagement', name: '咨询项目', layer: 'consulting', archimateRef: 'Engagement / Service', properties: [{ name: 'year', label: '年份', datatype: 'number' }, { name: 'projectType', label: '项目类型', datatype: 'string' }, { name: 'period', label: '服务周期', datatype: 'string' }, { name: 'team', label: '负责团队', datatype: 'string' }] },
  { key: 'method', name: '方法', layer: 'consulting', archimateRef: 'Method', properties: [] },
  { key: 'skill', name: '技能', layer: 'consulting', archimateRef: 'Skill / Tool', properties: [{ name: 'phase', label: '所属阶段', datatype: 'enum', enum: [...PHASE_KEYS], enumLabels: PHASE_LABELS }, { name: 'domain', label: '专业域', datatype: 'string' }, { name: 'internal', label: '平台内部工具', datatype: 'boolean' }, { name: 'inputs', label: '输入', datatype: 'string', multiple: true }, { name: 'outputs', label: '输出交付物', datatype: 'string', multiple: true }, { name: 'writes', label: '写回的本体对象', datatype: 'string', multiple: true }, { name: 'version', label: '版本', datatype: 'string' }] },
  { key: 'deliverable', name: '交付物', layer: 'consulting', archimateRef: 'Deliverable', properties: [{ name: 'stage', label: '所属阶段', datatype: 'enum', enum: [...PHASE_KEYS], enumLabels: PHASE_LABELS, required: true }] },
];

/** 内置默认关系类型（与 seed/ontology/schema.json 保持一致） */
export const DEFAULT_RELATION_TYPES: RelationTypeDef[] = [
  { key: 'concerns', name: '关注驱动力', inverseName: '被干系人关注', from: ['stakeholder'], to: ['driver'], description: '干系人 → 驱动力：这个干系人关心哪些变化' },
  { key: 'triggers', spine: true, name: '触发评估', inverseName: '由驱动力触发', from: ['driver'], to: ['assessment'], description: '驱动力 → 评估：这个变化促使企业做了哪些评估' },
  { key: 'based_on', spine: true, name: '基于评估', inverseName: '支撑目标', from: ['goal'], to: ['assessment'], description: '战略目标 → 评估：目标依据哪些评估提出', cardinality: [{ source: 'from', min: 1, ruleId: 'goal-based-on-assessment' }] },
  { key: 'identifies_gap', name: '指出能力差距', inverseName: '被评估指出差距', from: ['assessment'], to: ['capability'], description: '评估 → 业务能力：评估发现哪些能力存在差距' },
  { key: 'intends', name: '意图达成', inverseName: '被目标指向', from: ['goal'], to: ['outcome'], description: '战略目标 → 价值成效：这个目标希望兑现哪些成效（1:n）', cardinality: [{ source: 'from', min: 1, ruleId: 'goal-intends-outcome' }] },
  { key: 'supports', name: '支撑成效', inverseName: '由能力支撑', from: ['capability'], to: ['outcome'], description: '业务能力 → 价值成效：这项能力直接支撑哪些成效', cardinality: [{ source: 'to', min: 1, ruleId: 'outcome-supported-by-capability' }] },
  { key: 'requires', spine: true, name: '要求能力', inverseName: '被目标要求', from: ['goal'], to: ['capability'], description: '战略目标 → 业务能力：达成目标需要哪些能力' },
  { key: 'measured_by', name: '由指标度量', inverseName: '度量成效', from: ['outcome'], to: ['indicator'], description: '价值成效 → 指标：用哪些指标判断成效是否达成', cardinality: [{ source: 'from', min: 1, ruleId: 'outcome-measured-by' }] },
  { key: 'includes_capability', spine: true, name: '包含能力', inverseName: '属于价值流', from: ['value_stream'], to: ['capability'], description: '价值流 → 业务能力：价值流的各阶段由哪些能力支撑' },
  { key: 'uses_capability', name: '使用能力', inverseName: '被场景使用', from: ['scenario'], to: ['capability'], description: '业务场景 → 业务能力：场景调用哪些能力' },
  { key: 'uses_object', spine: true, name: '使用业务对象', inverseName: '被使用', from: ['capability', 'scenario', 'process'], to: ['business_object'], description: '能力 / 场景 / 流程 → 业务对象：它们读取或产生哪些业务对象' },
  { key: 'responsible_for', name: '负责', inverseName: '由组织单元负责', from: ['organization_unit'], to: ['capability', 'project', 'policy'], description: '组织单元 → 能力 / 项目 / 治理机制：该单元对哪些能力、项目或治理机制负责' },
  { key: 'realized_by', spine: true, name: '由流程实现', inverseName: '实现能力', from: ['capability'], to: ['process'], description: '业务能力 → 业务流程：能力由哪些流程实现' },
  { key: 'materialized_as', spine: true, name: '物化为数据', inverseName: '物化自业务对象', from: ['business_object'], to: ['data'], description: '业务对象 → 数据：业务对象在系统中物化为哪些数据（1:n）', cardinality: [{ source: 'from', min: 1, ruleId: 'business-object-materialized' }] },
  { key: 'uses_data', spine: true, name: '使用数据', inverseName: '被使用', from: ['process', 'application'], to: ['data'], description: '流程 / 应用 → 数据：它们读取或产生哪些数据' },
  { key: 'supports_process', spine: true, name: '支撑流程', inverseName: '由应用支撑', from: ['application'], to: ['process'], description: '应用 → 业务流程：应用支撑哪些流程' },
  { key: 'deployed_on', spine: true, name: '部署于', inverseName: '承载应用', from: ['application'], to: ['technology'], description: '应用 → 技术：应用部署在哪些云资源、中间件、网络或设备之上' },
  { key: 'constrains', name: '约束', inverseName: '受约束', from: ['policy', 'principle', 'obligation'], to: ['capability', 'data', 'application', 'technology', 'project', 'goal', 'initiative'], pairs: [{ from: 'policy', to: 'capability' }, { from: 'policy', to: 'data' }, { from: 'policy', to: 'application' }, { from: 'policy', to: 'technology' }, { from: 'principle', to: 'goal' }, { from: 'principle', to: 'initiative' }, { from: 'obligation', to: 'capability' }, { from: 'obligation', to: 'data' }, { from: 'obligation', to: 'application' }, { from: 'obligation', to: 'technology' }, { from: 'obligation', to: 'project' }], description: '治理机制 → 能力 / 数据 / 应用 / 技术；原则 → 目标 / 举措；合规要求 → 能力 / 数据 / 应用 / 技术 / 项目：规范性对象对被治理对象的约束' },
  { key: 'decomposes', spine: true, name: '分解为项目', inverseName: '归属于举措', from: ['initiative'], to: ['project'], description: '举措 → 项目：举措分解为哪些项目（每个项目恰归属一个举措）', cardinality: [{ source: 'to', min: 1, max: 1, ruleId: 'project-belongs-to-initiative' }] },
  { key: 'builds', spine: true, name: '建设', inverseName: '由项目建设', from: ['project'], to: ['data', 'application', 'technology', 'process', 'policy', 'organization_unit'], description: '项目 → 数据 / 应用 / 技术 / 流程 / 治理机制 / 组织单元：项目建设或交付哪些数据 / 应用 / 技术 / 流程 / 治理机制 / 组织单元', cardinality: [{ source: 'from', min: 1, ruleId: 'project-builds-solution' }] },
  { key: 'strengthens', name: '强化能力', inverseName: '由项目强化', from: ['project'], to: ['capability'], description: '项目 → 业务能力：项目提升哪些能力的成熟度', cardinality: [{ source: 'from', min: 1, ruleId: 'project-strengthens-capability' }] },
  { key: 'contributes_to', name: '贡献成效', inverseName: '由举措贡献', from: ['initiative'], to: ['outcome'], description: '举措 → 价值成效：举措直接贡献哪些成效（ROI 收益项的归因依据）' },
  { key: 'measures', name: '度量', inverseName: '被指标度量', from: ['indicator'], to: ['capability', 'initiative'], description: '指标 → 能力 / 举措：指标直接度量哪些能力或举措' },
  { key: 'delivers', name: '交付', inverseName: '由项目交付', from: ['project'], to: ['deliverable'], description: '项目 → 交付物：项目交付哪些成果件' },
  { key: 'guides', name: '指导', inverseName: '由方法指导', from: ['method'], to: ['deliverable', 'initiative'], description: '方法 → 交付物 / 举措：用哪些方法生成交付物或推进举措' },
  { key: 'addresses', name: '回应', inverseName: '由咨询项目回应', from: ['engagement'], to: ['driver', 'assessment', 'goal'], description: '咨询项目 → 驱动力 / 评估 / 战略目标：这个咨询项目回应哪些变化、依据哪些评估、服务哪些目标' },
  { key: 'applies', name: '采用', inverseName: '被咨询项目采用', from: ['engagement'], to: ['method'], description: '咨询项目 → 方法：项目按哪些方法开展' },
  { key: 'produces', name: '产出', inverseName: '由咨询项目产出', from: ['engagement'], to: ['deliverable'], description: '咨询项目 → 交付物：项目向客户交付哪些成果件' },
  { key: 'proposes', name: '规划', inverseName: '由咨询项目规划', from: ['engagement'], to: ['project'], description: '咨询项目 → 项目：咨询项目为客户规划 / 推荐了哪些转型项目（项目仍由举措分解，具体内容由交付物定义）' },
  { key: 'implemented_by', spine: true, name: '实现为', inverseName: '实现', from: ['method'], to: ['skill'], description: '方法 → 技能：方法由平台上哪些技能（智能体可执行的步骤与工具）落实' },
  { key: 'outputs', spine: true, name: '产出', inverseName: '由技能产出', from: ['skill'], to: ['deliverable'], description: '技能 → 交付物：技能执行后生成交付物的哪些部分' },
  { key: 'specifies', spine: true, name: '定义', inverseName: '由交付物定义', from: ['deliverable'], to: ['assessment', 'capability', 'data', 'application', 'technology', 'initiative', 'project', 'indicator'], description: '交付物 → 评估 / 业务能力 / 数据资产 / 应用系统 / 技术组件 / 举措 / 项目 / 指标：交付物写回或定义了企业图谱中的哪些对象' },
  { key: 'satisfies', name: '满足合规要求', inverseName: '由治理机制满足', from: ['policy'], to: ['obligation'], description: '治理机制 → 合规要求：该机制满足哪些合规要求（每项要求至少一个机制）', cardinality: [{ source: 'to', min: 1, ruleId: 'obligation-satisfied' }] },
  { key: 'mitigates', name: '缓解评估风险', inverseName: '被治理机制缓解', from: ['policy'], to: ['assessment'], description: '治理机制 → 评估：该机制缓解哪些评估指出的风险或差距' },
  { key: 'affects', name: '影响', inverseName: '受评估影响', from: ['assessment'], to: ['outcome', 'data', 'application', 'technology', 'initiative'], description: '评估 → 成效 / 数据 / 应用 / 技术 / 举措：评估结论影响哪些对象（差距侵蚀的成效、风险涉及的数据、应用与技术）' },
  { key: 'depends_on', name: '依赖于', inverseName: '被依赖', from: ['initiative', 'capability', 'deliverable'], to: ['initiative', 'capability', 'application', 'deliverable'], pairs: [{ from: 'initiative', to: 'initiative' }, { from: 'capability', to: 'capability' }, { from: 'capability', to: 'application' }, { from: 'deliverable', to: 'deliverable' }], description: '举措 → 举措：执行顺序上的前置依赖；能力 → 能力 / 应用：能力运转依赖的其他能力或应用；交付物 → 交付物：同一咨询项目内后一阶段的交付物以前一阶段交付物为输入（不能成环）', cardinality: [{ source: 'none', ruleId: 'depends-on-acyclic' }] },
];

/** 内置默认成熟度模型（与 seed/ontology/schema.json 保持一致）：主模型面向 AI 原生时代重新定义等级与维度，传统标准只作参照；DCMM 仅作数据管理领域的辅助口径 */
export const DEFAULT_MATURITY_MODELS: MaturityModel[] = [
  // 主模型放在首位：项目评估结论、企业上下文与成熟度页签都取「第一个带维度的模型」为主模型
  { key: 'digital-transformation', name: '数智化成熟度模型（平台主模型）', source: '平台模型：参考 GB/T 43439-2023、IOMM 等，按 AI 原生时代重构等级与维度', appliesTo: ['capability'], description: '面向数智化时代的主成熟度模型：以「数据成为生产要素、AI 嵌入核心业务、能力平台化复用、生态协同」为演进主线，按七个维度给业务能力打分（L1 起步级 → L5 生态智能级）。传统标准只作参照，不作为唯一依据；数据管理能力可另按 DCMM 辅助模型细化', levels: [{ level: 1, name: '起步级', description: '信息化孤岛：系统各自为政、数据靠人工汇总，数智化只是零散工具尝试，没有整体战略与投入' }, { level: 2, name: '连接级', description: '流程数字化：核心业务线上化、系统初步集成、主数据开始统一，用报表看经营' }, { level: 3, name: '数据驱动级', description: '数据资产化：数据贯通并治理，指标体系驱动经营决策，流程自动化（RPA / 规则引擎）普及' }, { level: 4, name: '智能协同级', description: 'AI 嵌入业务：大模型与智能体进入核心流程、人机协同决策，能力平台化复用，数据要素可计量' }, { level: 5, name: '生态智能级', description: '数智原生：智能体自主编排与持续优化，数据要素对外流通，与生态伙伴共创价值' }], dimensions: [{ key: 'strategy', name: '数智战略与治理' }, { key: 'organization', name: '组织与数智人才' }, { key: 'process', name: '业务流程与场景' }, { key: 'data', name: '数据要素与治理' }, { key: 'technology', name: '技术平台与架构' }, { key: 'intelligence', name: 'AI 与智能应用' }, { key: 'value', name: '价值实现与生态' }] },
  { key: 'dcmm', name: '数据管理能力成熟度（参考 DCMM GB/T 36073-2018）', source: 'GB/T 36073-2018，按数据要素化实践补充', appliesTo: ['capability'], description: '辅助模型：只用于细化「数据管理能力」一类能力的评估，等级沿用 DCMM 五级并补充数据资产化、数据服务与数据要素流通的要求；不作为数智化转型的整体口径', levels: [{ level: 1, name: '初始级', description: '数据管理是项目级临时活动，没有正式流程，数据靠人工整理' }, { level: 2, name: '受管理级', description: '核心数据有责任人与规范流程并重复执行，基础数据标准与质量规则已建立' }, { level: 3, name: '稳健级', description: '数据治理贯穿组织，主数据与指标口径统一，数据以服务方式供给业务' }, { level: 4, name: '量化管理级', description: '以质量、成本与价值指标度量并优化，数据资产可盘点、可计量' }, { level: 5, name: '优化级', description: '数据作为生产要素对外流通与变现，支撑 AI 训练与推理，持续创新' }], dimensions: [{ key: 'data-strategy', name: '数据战略' }, { key: 'data-governance', name: '数据治理' }, { key: 'data-architecture', name: '数据架构' }, { key: 'data-application', name: '数据应用' }, { key: 'data-security', name: '数据安全' }, { key: 'data-quality', name: '数据质量' }, { key: 'data-standards', name: '数据标准' }, { key: 'data-lifecycle', name: '数据生存周期' }] },
  { key: 'capability', name: '通用能力成熟度（不分维度）', source: '平台模型：等级语义与主模型一致', appliesTo: ['capability'], description: '不分维度的通用五级，等级语义与主模型一致（起步 → 连接 → 数据驱动 → 智能协同 → 生态智能），仅作个别能力的补充记录', levels: [{ level: 1, name: '起步级', description: '靠人工与经验执行，工具零散，没有正式流程' }, { level: 2, name: '连接级', description: '流程已定义并有系统支撑，结果可重复，局部线上化' }, { level: 3, name: '数据驱动级', description: '流程标准化并在组织内推广，有明确 Owner，以指标与数据驱动改进' }, { level: 4, name: '智能协同级', description: 'AI 与自动化嵌入流程，人机协同，能力平台化可复用' }, { level: 5, name: '生态智能级', description: '能力可对外输出，与生态伙伴协同并持续自适应优化' }] },
];

/** 内置默认业务规则（与 seed/ontology/schema.json 保持一致） */
export const DEFAULT_RULES: RuleDef[] = [
  { id: 'goal-based-on-assessment', category: 'integrity', severity: 'error', scope: 'goal', expression: '每个战略目标至少基于一个评估（based_on 出边 ≥ 1）', description: '战略目标必须有评估依据，不能凭空提出', enabled: true },
  { id: 'goal-intends-outcome', category: 'structural', severity: 'error', scope: 'goal', expression: '每个战略目标至少指向一个价值成效（intends 出边 ≥ 1）', description: '目标必须说明要兑现哪些成效', enabled: true },
  { id: 'outcome-supported-by-capability', category: 'structural', severity: 'error', scope: 'outcome', expression: '每个价值成效至少被一个业务能力支撑（supports 入边 ≥ 1）', description: '成效必须能追溯到支撑它的能力', enabled: true },
  { id: 'outcome-measured-by', category: 'measurement', severity: 'error', scope: 'outcome', expression: '每个价值成效至少由一个指标度量（measured_by 出边 ≥ 1）', description: '成效必须可度量', enabled: true },
  { id: 'business-object-materialized', category: 'structural', severity: 'error', scope: 'business_object', expression: '每个业务对象至少物化为一个数据（materialized_as 出边 ≥ 1）', description: '业务对象必须有数据落地，否则无法被系统使用', enabled: true },
  { id: 'capability-maturity', category: 'integrity', severity: 'error', scope: 'capability', expression: 'capability.maturity 必填，且 maturity.model 的 appliesTo 含 capability', description: '每项业务能力必须有成熟度评估（现状 / 目标）', enabled: true },
  { id: 'initiative-roi', category: 'financial', severity: 'error', scope: 'initiative', expression: 'initiative.roi：investment > 0，annualCost ≥ 0，horizonYears ∈ 1–30，benefits 非空且各项 annual > 0、attribution ∈ (0,1]、probability ∈ (0,1]', description: '每个举措必须有完整的 ROI 模型（投入、年限、收益及归因）', enabled: true },
  { id: 'depends-on-acyclic', category: 'structural', severity: 'error', scope: 'depends_on', expression: 'depends_on 子图无环（findCycle 为空）', description: '举措 / 能力 / 交付物依赖关系不能成环', enabled: true },
  { id: 'indicator-referenced', category: 'integrity', severity: 'error', scope: 'indicator', expression: '每个指标至少被一个成效度量（measured_by 入边）或直接度量一个能力 / 举措（measures 出边）', description: '孤立指标没有度量对象', enabled: true },
  { id: 'project-belongs-to-initiative', category: 'structural', severity: 'error', scope: 'project', expression: '每个项目恰归属一个举措（decomposes 入边 = 1）', description: '项目必须挂在举措下', enabled: true },
  { id: 'project-builds-solution', category: 'structural', severity: 'error', scope: 'project', expression: '每个项目至少建设一个数据 / 应用 / 技术 / 流程 / 治理机制 / 组织单元（builds 出边 ≥ 1）', description: '项目必须有可交付的数据 / 应用 / 技术 / 流程 / 治理机制 / 组织单元', enabled: true },
  { id: 'project-strengthens-capability', category: 'structural', severity: 'error', scope: 'project', expression: '每个项目至少强化一个业务能力（strengthens 出边 ≥ 1）', description: '项目必须说明提升哪些能力', enabled: true },
  { id: 'obligation-satisfied', category: 'compliance', severity: 'error', scope: 'obligation', expression: '每项合规要求至少被一个治理机制满足（satisfies 入边 ≥ 1）', description: '合规要求必须有对应的治理机制', enabled: true },
];

/** ROI 模型的基本检查（与前端共用文案）；入参放宽以便校验未经过类型收敛的输入 */
type RoiLike = { investment?: number; annualCost?: number; horizonYears?: number; benefits?: { category?: unknown; annual?: number; attribution?: number; probability?: number }[] };
export function roiProblems(r: RoiLike | undefined): string[] {
  if (!r) return ['缺少 ROI 模型'];
  const problems: string[] = [];
  if (!(r.investment! > 0)) problems.push('investment 须大于 0');
  if (!(r.annualCost! >= 0)) problems.push('annualCost 须不小于 0');
  if (!(Number.isInteger(r.horizonYears) && r.horizonYears! >= 1 && r.horizonYears! <= 30)) problems.push('horizonYears 须为 1–30 的整数');
  if (!Array.isArray(r.benefits) || !r.benefits.length) problems.push('至少一项收益');
  else
    r.benefits.forEach((b, i) => {
      const p = `benefits[${i}]`;
      if (!b || !enumValue(b.category, BENEFIT_CATEGORIES)) problems.push(`${p}.category 须为 ${BENEFIT_CATEGORIES.join(' | ')}`);
      if (!(Number(b?.annual) > 0)) problems.push(`${p}.annual 须大于 0`);
      if (!(Number(b?.attribution) > 0 && Number(b?.attribution) <= 1)) problems.push(`${p}.attribution 须在 (0, 1] 内`);
      if (b?.probability !== undefined && !(b.probability > 0 && b.probability <= 1)) problems.push(`${p}.probability 须在 (0, 1] 内`);
    });
  return problems;
}

export function emptyGraph(schema: OntologySchema): OntologyGraph {
  return { schema, nodes: [], edges: [], engagements: [] };
}

/** 内置默认分层（与 seed/ontology/schema.json 保持一致） */
export const DEFAULT_LAYERS: OntologySchema['layers'] = [
  { key: 'driver', name: '战略动因层', description: '为什么转：驱动力、干系人、评估、战略目标与价值成效、原则、合规要求（ArchiMate 动机层）' },
  { key: 'business', name: '业务架构层', description: '做什么：业务能力、价值流、业务流程、业务场景、业务对象、组织单元、治理机制（TOGAF 业务架构 / BIZBOK）' },
  { key: 'solution', name: 'IT 架构层', description: '靠什么实现：数据资产、应用系统、技术组件（TOGAF 数据 / 应用 / 技术架构）' },
  { key: 'change', name: '变革实施层', description: '怎么落地：举措及其分解出的项目，携带投资与收益' },
  { key: 'measurement', name: '度量层', description: '怎么度量：指标口径、目标值与当前值' },
  { key: 'consulting', name: '咨询过程层', description: '怎么交付：咨询项目采用方法、方法实现为技能、技能产出交付物，交付物定义企业对象' },
];

// ── 解析：数据库 / 种子中的模式定义与图数据 ─────────────────────────────────
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const strList = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** 枚举取值：不在允许范围内时返回 undefined */
export function enumValue<T extends string>(v: unknown, allowed: readonly T[]): T | undefined {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
}

const LAYER_KEYS = ONTOLOGY_LAYERS.join(' | ');
const RULE_CATEGORIES = ['structural', 'integrity', 'compliance', 'financial', 'measurement'] as const;
const RULE_SEVERITIES = ['error', 'warning'] as const;

/** 解析模式定义：缺失的段落回退内置默认，结构问题聚合报告（不中断）；issues 非空时调用方应视为无效 */
export function parseOntologySchema(raw: unknown): ParseResult<OntologySchema> {
  const issues: OntologyIssue[] = [];
  const add = (message: string) => issues.push({ code: 'ONTOLOGY_TYPE', message });
  const o = isRecord(raw) ? raw : {};
  const ontologyId = str(o.ontologyId);
  const version = str(o.version);
  const name = str(o.name);
  if (!ontologyId) add('ontologyId 不能为空');
  if (!version) add('version 不能为空');
  if (!name) add('name 不能为空');

  const revisions: SchemaRevision[] = [];
  list(o.revisions).forEach((r, i) => {
    const v = isRecord(r) ? str(r.version) : undefined;
    const description = isRecord(r) ? str(r.description) : undefined;
    if (!v || !description) {
      add(`revisions[${i}]：需含 version / description`);
      return;
    }
    revisions.push({ version: v, date: isRecord(r) ? str(r.date) : undefined, description });
  });

  const layers: OntologySchema['layers'] = [];
  list(o.layers).forEach((l, i) => {
    if (!isRecord(l)) return;
    const key = enumValue(l.key, ONTOLOGY_LAYERS);
    const lname = str(l.name);
    if (!key || !lname) {
      add(`layers[${i}]：分层需含 key（${LAYER_KEYS}）与 name`);
      return;
    }
    layers.push({ key, name: lname, description: str(l.description) });
  });

  const nodeTypes: NodeTypeDef[] = [];
  list(o.nodeTypes).forEach((t, i) => {
    if (!isRecord(t)) {
      if (t !== undefined) add(`nodeTypes[${i}]：需为对象（实际 ${describe(t)}）`);
      return;
    }
    const key = str(t.key);
    const tname = str(t.name);
    const layer = enumValue(t.layer, ONTOLOGY_LAYERS);
    if (!key || !tname || !layer) {
      add(`nodeTypes.${key ?? i}：节点类型需含 key / name / layer（${LAYER_KEYS}）`);
      return;
    }
    const properties: PropertyDef[] = [];
    list(t.properties).forEach((p) => {
      if (!isRecord(p)) return;
      const pname = str(p.name);
      const datatype = enumValue(p.datatype, ['string', 'number', 'boolean', 'enum', 'ref', 'date'] as const);
      if (!pname || !datatype) {
        add(`nodeTypes.${key}.properties.${pname ?? '?'}：属性需含 name 与 datatype（string | number | boolean | enum | ref | date）`);
        return;
      }
      const enm = strList(p.enum);
      const enumLabels = isRecord(p.enumLabels) ? Object.fromEntries(Object.entries(p.enumLabels).filter((e): e is [string, string] => typeof e[1] === 'string')) : undefined;
      if (datatype === 'enum' && !enm?.length) add(`nodeTypes.${key}.properties.${pname}：枚举属性需含非空 enum`);
      if (enumLabels) for (const v of enm ?? []) if (!enumLabels[v]) add(`nodeTypes.${key}.properties.${pname}：枚举值 ${v} 缺少中文名`);
      properties.push({ name: pname, label: str(p.label) ?? pname, datatype, required: p.required === true, multiple: p.multiple === true, enum: enm, enumLabels, refType: str(p.refType), description: str(p.description) });
    });
    nodeTypes.push({ key, name: tname, layer, archimateRef: str(t.archimateRef) ?? key, description: str(t.description), properties });
  });

  const relationTypes: RelationTypeDef[] = [];
  list(o.relationTypes).forEach((r, i) => {
    if (!isRecord(r)) {
      if (r !== undefined) add(`relationTypes[${i}]：需为对象（实际 ${describe(r)}）`);
      return;
    }
    const key = str(r.key);
    const from = strList(r.from);
    const to = strList(r.to);
    if (!key || !from?.length || !to?.length) {
      add(`relationTypes：关系 ${key ?? '?'} 需含 key / from / to`);
      return;
    }
    // pairs / cardinality 缺省时保持 undefined（空数组会被 relationPairs 当成“无组合”而不画线）
    const pairs = list(r.pairs).flatMap((pair) => (isRecord(pair) && str(pair.from) && str(pair.to) ? [{ from: str(pair.from)!, to: str(pair.to)! }] : []));
    const cardinality = list(r.cardinality).flatMap((c): CardinalityDef[] => {
      if (!isRecord(c)) return [];
      const source = enumValue(c.source, ['from', 'to', 'none'] as const);
      if (!source) {
        add(`relationTypes：关系 ${key} 的 cardinality.source 须为 from | to | none`);
        return [];
      }
      return [{ source, min: num(c.min), max: num(c.max), ruleId: str(c.ruleId) }];
    });
    relationTypes.push({
      key: key as RelationTypeDef['key'],
      name: str(r.name) ?? key,
      inverseName: str(r.inverseName),
      from,
      to,
      pairs: pairs.length ? pairs : undefined,
      cardinality: cardinality.length ? cardinality : undefined,
      spine: r.spine === true,
      description: str(r.description),
    });
  });

  const maturityModels: MaturityModel[] = [];
  list(o.maturityModels).forEach((m) => {
    if (!isRecord(m)) return;
    const key = str(m.key);
    const mname = str(m.name);
    const levels = list(m.levels).flatMap((lv) => (isRecord(lv) && num(lv.level) && str(lv.name) && str(lv.description) ? [{ level: num(lv.level)!, name: str(lv.name)!, description: str(lv.description)! }] : []));
    if (!key || !mname || !levels.length) {
      add(`maturityModels：成熟度模型 ${key ?? '?'} 需含 key / name / levels`);
      return;
    }
    const dimensions = list(m.dimensions).flatMap((d) => (isRecord(d) && str(d.key) && str(d.name) ? [{ key: str(d.key)!, name: str(d.name)! }] : []));
    maturityModels.push({ key, name: mname, description: str(m.description), source: str(m.source), appliesTo: strList(m.appliesTo), levels, dimensions: dimensions.length ? dimensions : undefined });
  });

  const rules: RuleDef[] = [];
  list(o.rules).forEach((r) => {
    if (!isRecord(r)) return;
    const id = str(r.id);
    const description = str(r.description);
    const category = enumValue(r.category, RULE_CATEGORIES);
    if (!id || !description || !category) {
      add(`rules：规则 ${id ?? '?'} 需含 id / description / category（${RULE_CATEGORIES.join(' | ')}）`);
      return;
    }
    rules.push({ id, description, enabled: r.enabled !== false, category, severity: enumValue(r.severity, RULE_SEVERITIES) ?? 'error', scope: str(r.scope), expression: str(r.expression) });
  });

  // 段落缺失或全部无效时回退内置默认，保证调用方仍能拿到可用的模式
  const finalNodeTypes = nodeTypes.length ? nodeTypes : DEFAULT_NODE_TYPES;
  const finalRelations = relationTypes.length ? relationTypes : DEFAULT_RELATION_TYPES;
  const typeKeys = new Set(finalNodeTypes.map((t) => t.key));
  for (const r of finalRelations) for (const k of [...r.from, ...r.to]) if (!typeKeys.has(k)) add(`relationTypes：关系 ${r.key} 的端点类型 ${k} 未定义`);
  // 关系 key 须在内置关系清单内，便于类型安全地使用
  for (const r of finalRelations) if (!enumValue(r.key, RELATION_TYPES)) add(`relationTypes：关系 ${r.key} 不在内置关系清单内`);

  return {
    value: {
      ontologyId: ontologyId ?? 'unknown',
      version: version ?? '0',
      status: enumValue(o.status, ['draft', 'active', 'deprecated'] as const) ?? 'draft',
      name: name ?? ontologyId ?? '未命名模式',
      description: str(o.description),
      revisions: revisions.length ? revisions : undefined,
      layers: layers.length ? layers : DEFAULT_LAYERS,
      nodeTypes: finalNodeTypes,
      relationTypes: finalRelations,
      maturityModels: maturityModels.length ? maturityModels : DEFAULT_MATURITY_MODELS,
      rules: rules.length ? rules : DEFAULT_RULES,
    },
    issues,
  };
}

/** 种子图文件（seed/ontology/*.json）解析后的结构：与 OntologyGraph 相同（不含 schema），边已转成 fromId / toId */
export type OntologySeedFile = Omit<OntologyGraph, 'schema'>;

/** 解析种子图（reference.json / 企业 json）：结构问题聚合报告，合法的节点照常保留；enterpriseId 为 null 表示参考本体 */
export function parseOntologySeed(raw: unknown, enterpriseId: string | null = null): ParseResult<OntologySeedFile> {
  const issues: OntologyIssue[] = [];
  const add = (message: string) => issues.push({ code: 'ONTOLOGY_REF', message });
  if (!isRecord(raw)) {
    add('种子文件需为对象');
    return { issues };
  }
  const nodes: OntologyNode[] = [];
  list(raw.nodes).forEach((n) => {
    if (!isRecord(n)) return;
    const id = str(n.id);
    const type = str(n.type);
    const name = str(n.name);
    if (!id || !type || !name) {
      add(`节点需含 id / type / name：${JSON.stringify(n)}`);
      return;
    }
    const status = enumValue(n.status, ['hypothesis', 'confirmed'] as const);
    if (!status) add(`节点 ${id} 的 status 须为 hypothesis | confirmed`);
    nodes.push({
      id,
      type,
      name,
      summary: str(n.summary),
      status: status ?? 'hypothesis',
      sortOrder: num(n.sortOrder),
      attrs: isRecord(n.attrs) ? (n.attrs as Record<string, unknown>) : undefined,
      maturity: isRecord(n.maturity) ? (n.maturity as unknown as OntologyNode['maturity']) : undefined,
      roi: isRecord(n.roi) ? (n.roi as unknown as OntologyNode['roi']) : undefined,
      refs: strList(n.refs),
      enterpriseId,
    });
  });
  const edges: OntologySeedFile['edges'] = [];
  list(raw.edges).forEach((e) => {
    const from = isRecord(e) ? str(e.from) : undefined;
    const to = isRecord(e) ? str(e.to) : undefined;
    const type = isRecord(e) ? str(e.type) : undefined;
    if (!from || !to || !type) {
      add(`边需含 from / to / type：${JSON.stringify(e)}`);
      return;
    }
    if (!enumValue(type, RELATION_TYPES)) {
      add(`边 ${from}→${to} 的关系类型 ${type} 未定义`);
      return;
    }
    edges.push({ fromId: from, toId: to, type: type as RelationType });
  });
  const engagements: OntologyEngagement[] = [];
  list(raw.engagements).forEach((g) => {
    const gname = isRecord(g) ? str(g.name) : undefined;
    if (!isRecord(g) || !gname || !Array.isArray(g.diagnosis) || !Array.isArray(g.planning)) {
      add(`互动需含 name / diagnosis / planning：${gname ?? JSON.stringify(g)}`);
      return;
    }
    engagements.push({ id: str(g.id), nodeId: str(g.nodeId), name: gname, year: num(g.year), summary: str(g.summary), diagnosis: strList(g.diagnosis) ?? [], planning: strList(g.planning) ?? [] });
  });
  return { value: { nodes, edges, engagements }, issues };
}

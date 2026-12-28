// 类型体系配置的领域类型
// 对应规范：docs/PLATFORM_BLUEPRINT.md §6.1（CapabilityDomain / ProjectType / LifecycleTemplate / StageDefinition）

export type EngagementModel =
  | 'planning'
  | 'assessment'
  | 'implementation'
  | 'accompany'
  | 'presales'
  | 'training';

export type ConfigStatus = 'draft' | 'active' | 'deprecated';

export type GateSeverity = 'block' | 'warn';

/** 活动定义（StageDefinition.default_activities 为通用活动；ProjectType.activities 为类型专属活动，不含 key，key 即对象键） */
export interface ActivityDef {
  key: string;
  name: string;
  process_agent: string;
  skill_hints: string[];
}

export interface TypeActivity {
  name: string;
  process_agent: string;
  skill_hints: string[];
}

/** 门禁规则 */
export interface Gate {
  rule: string;
  severity: GateSeverity;
  checker: string;
}

/** 元阶段定义（平台内置） */
export interface StageDefinition {
  key: string;
  name: string;
  purpose: string;
  optional_by_default: boolean;
  /** 合法前置阶段；为空表示必须是首阶段 */
  allowed_predecessors: string[];
  default_activities: ActivityDef[];
  default_gates: Gate[];
  default_deliverables: string[];
  entry_criteria: string;
  exit_criteria: string;
  handoff_schema: Record<string, string>;
}

/** stages/stage-definitions.yaml 的文件结构 */
export interface StageDefinitionsFile {
  version: string;
  status: ConfigStatus;
  stages: StageDefinition[];
}

/** 专业域 */
export interface CapabilityDomain {
  id: string;
  name: string;
  name_en?: string;
  description?: string;
  reference_frameworks: string[];
  agent_ids: string[];
  skill_ids: string[];
  knowledge_tags: string[];
  icon?: string;
  sort_order?: number;
  status: ConfigStatus;
  version: string;
}

/** LifecycleTemplate.stages[] 元素（内嵌、有序） */
export interface TemplateStage {
  stage_key: string;
  required: boolean;
  default_activities: string[];
  gates: Gate[];
  expected_deliverables: string[];
  handoff_outputs: string[];
}

/** 生命周期模板 */
export interface LifecycleTemplate {
  id: string;
  name: string;
  version: string;
  entry_criteria?: string;
  exit_criteria?: string;
  parallel_groups: string[][];
  stages: TemplateStage[];
  status: ConfigStatus;
}

/** ProjectType.stage_overrides[stage_key] */
export interface StageOverride {
  default_activities?: string[];
  gates?: Gate[];
  expected_deliverables?: string[];
}

export interface DefaultRole {
  role: string;
  count: number;
  responsibilities?: string[];
}

/** 项目类型（主题 × 形态） */
export interface ProjectType {
  id: string;
  name: string;
  domain_id: string;
  secondary_domain_ids: string[];
  engagement_model: EngagementModel;
  lifecycle_template_id: { id: string; version: string };
  typical_scope?: string;
  /** 类型专属活动，key → 定义 */
  activities: Record<string, TypeActivity>;
  stage_overrides: Record<string, StageOverride>;
  default_roles: DefaultRole[];
  deliverable_pack_ids: string[];
  eval_suite_id?: string;
  status: ConfigStatus;
  version: string;
}

/** 加载完成后的注册表：全部引用已通过校验 */
export interface Registry {
  stageDefinitions: Map<string, StageDefinition>;
  domains: Map<string, CapabilityDomain>;
  /** key 为 `${id}@${version}` */
  lifecycles: Map<string, LifecycleTemplate>;
  projectTypes: Map<string, ProjectType>;
}

export type IssueCode =
  | 'MISSING_FILE'
  | 'YAML_PARSE'
  | 'SCHEMA'
  | 'DUPLICATE_ID'
  | 'UNKNOWN_STAGE'
  | 'LIFECYCLE_REF'
  | 'DOMAIN_REF'
  | 'OVERRIDE_STAGE'
  | 'UNKNOWN_ACTIVITY'
  | 'SKILL_REF'
  | 'STAGE_ORDER'
  // 内容目录一致性（checkRegistry）
  | 'SKILL_NOT_FOUND'
  | 'AGENT_NOT_FOUND'
  | 'AGENT_UNREGISTERED'
  /** 交付类 Skill 未被任何项目类型的主题域 / 活动引用（孤儿 Skill） */
  | 'SKILL_UNREFERENCED'
  | 'SKILL_NOT_MOUNTED'
  /** internal: true 的平台工具 Skill 被项目引用（skill_ids / skill_hints） */
  | 'INTERNAL_SKILL_REFERENCED'
  /** 转型本体：类型 / 属性形状不符 */
  | 'ONTOLOGY_TYPE'
  /** 转型本体：节点或边的引用不存在 */
  | 'ONTOLOGY_REF'
  /** 转型本体：业务规则未满足 */
  | 'ONTOLOGY_RULE'
  /** 转型本体：举措依赖成环 */
  | 'ONTOLOGY_CYCLE';

export interface ConfigIssue {
  code: IssueCode;
  /** 相对于配置根目录的文件路径 */
  file: string;
  /** YAML 内的取值路径 */
  path: string;
  message: string;
}

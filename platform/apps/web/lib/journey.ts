// 咨询旅程坐标：「我的项目」矩阵与「能力目录」矩阵共用同一横轴（服务形态 = 旅程阶段），
// 并定义交付元阶段（stage-definitions.yaml 的 key）落在哪个旅程阶段，保证两页对齐。

export interface EngagementModel {
  key: string;
  label: string;
  hint: string;
  /** 贯穿服务：适用于旅程任意阶段，不占横轴位置 */
  crossCutting?: boolean;
}

/** 服务形态：横轴为咨询旅程（评估 → 规划 → 实施 → 持续运营，对齐"规划—建设—运营—迭代"）；培训 / 售前为贯穿服务 */
export const ENGAGEMENT_MODELS: EngagementModel[] = [
  { key: 'assessment', label: '评估诊断', hint: '摸清现状与差距' },
  { key: 'planning', label: '规划设计', hint: '明确目标与路径' },
  { key: 'implementation', label: '实施落地', hint: '推进变革与优化' },
  { key: 'accompany', label: '持续运营', hint: '长期顾问与迭代' },
  { key: 'training', label: '培训赋能', hint: '提升组织能力', crossCutting: true },
  { key: 'presales', label: '售前支持', hint: '方案与投标支持', crossCutting: true },
];

export const engagementLabel = (key: string) => ENGAGEMENT_MODELS.find((m) => m.key === key)?.label ?? key;

/** 主题（专业域）排序：能力目录 sort_order 升序（转型战略 → 数据治理 → AI 应用 → IT 规划 / 组织变革 → 业务流程），未定义排最后，再按中文名 */
export function compareDomains(a: { name: string; sortOrder?: number }, b: { name: string; sortOrder?: number }): number {
  return (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name, 'zh-CN');
}

/** 交付元阶段 → 旅程阶段：启动 + 调研 = 评估诊断；设计 + 验证 = 规划设计；交付 = 实施落地；运营 = 持续运营 */
const STAGE_TO_JOURNEY: Record<string, string> = {
  mobilize: 'assessment',
  investigate: 'assessment',
  design: 'planning',
  validate: 'planning',
  deliver: 'implementation',
  operate: 'accompany',
};

/** 占横轴位置的旅程阶段（贯穿服务除外），按旅程顺序；stages 为其覆盖的交付元阶段 */
export const JOURNEY_STAGES: { key: string; label: string; stages: string[] }[] = ENGAGEMENT_MODELS.filter((m) => !m.crossCutting).map((m) => ({
  key: m.key,
  label: m.label,
  stages: Object.keys(STAGE_TO_JOURNEY).filter((s) => STAGE_TO_JOURNEY[s] === m.key),
}));

/** 元阶段所在的旅程阶段 key；未定义的元阶段返回 undefined */
export function journeyStageOf(metaStage: string): string | undefined {
  return STAGE_TO_JOURNEY[metaStage];
}

/** 一组元阶段所在的旅程阶段（按旅程顺序去重）；空数组表示全阶段通用 */
export function journeyStagesOf(metaStages: string[]): string[] {
  return JOURNEY_STAGES.map((j) => j.key).filter((key) => metaStages.some((s) => STAGE_TO_JOURNEY[s] === key));
}

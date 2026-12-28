// 项目类型模板硬门禁：阶段快照里每个活动的 skill_hints 都须解析到 Skill，且该 Skill 最近一次评测满足发布门禁
// （评测版本与生效版本一致 / 失败用例数 / 均分）；未全部通过时不能基于该类型启动新项目
import { resolveHint, type ContentCatalog, type ProjectType, type Registry } from '@digintel/core';
import { getEffectiveCatalog } from '@/lib/capabilities';
import { loadLatestEvals } from '@/lib/capability-catalog';
import { evaluateGate, loadGateConfig, type EvalSummaryRow, type GateConfig } from '@/lib/marketplace';
import { buildStageSnapshots, type StageSnapshot } from '@/lib/stages';

export interface TypeGateResult {
  ok: boolean;
  /** 未通过原因（ok = false 时非空） */
  reasons: string[];
}

/** 纯函数：按阶段快照逐活动检查 hint Skill，同一 Skill 只报一次 */
export function checkHintSkillGate(snapshots: StageSnapshot[], catalog: ContentCatalog, latestEvals: Map<string, EvalSummaryRow>, config: GateConfig): TypeGateResult {
  const reasons: string[] = [];
  const seen = new Set<string>();
  for (const snapshot of snapshots) {
    for (const activity of snapshot.activities) {
      for (const hint of activity.skill_hints) {
        const skillId = resolveHint(catalog, hint);
        if (!skillId) {
          reasons.push(`阶段「${snapshot.stageKey}」活动「${activity.name}」的 Skill 提示「${hint}」未找到对应 Skill`);
          continue;
        }
        if (seen.has(skillId)) continue;
        seen.add(skillId);
        const skill = catalog.skills.get(skillId);
        const result = evaluateGate({ kind: 'skill', capabilityId: skillId, version: skill?.version ?? '', latestEval: latestEvals.get(skillId) ?? null, issues: [], config });
        if (!result.ok) reasons.push(`Skill「${skill?.name ?? skillId}」（${activity.name}）：${result.reason}`);
      }
    }
  }
  return { ok: reasons.length === 0, reasons };
}

export interface GateContext {
  catalog: ContentCatalog;
  latestEvals: Map<string, EvalSummaryRow>;
  config: GateConfig;
}

/** 门禁所需上下文：生效目录（目录 + active 发布快照）+ 最近评测 + 门禁阈值；批量检查多个类型时复用 */
export async function loadGateContext(): Promise<GateContext> {
  const [catalog, latestEvals, config] = await Promise.all([getEffectiveCatalog(), loadLatestEvals(), loadGateConfig()]);
  return { catalog, latestEvals, config };
}

/** 计算项目类型当前的门禁结果 */
export async function evaluateProjectTypeGate(registry: Registry, type: ProjectType, ctx?: GateContext): Promise<TypeGateResult> {
  const c = ctx ?? (await loadGateContext());
  return checkHintSkillGate(buildStageSnapshots(registry, type), c.catalog, c.latestEvals, c.config);
}

/** 汇总为面向用户的说明 */
export function formatGateReasons(typeName: string, reasons: string[]): string {
  return `项目类型「${typeName}」的 Skill 评测门禁未通过，暂不能启动项目，请先修复并通过评测：${reasons.join('；')}`;
}

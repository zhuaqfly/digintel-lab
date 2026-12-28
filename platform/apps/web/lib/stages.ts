// 阶段快照与裁剪规则（纯函数，便于单测）
import { resolveActivities, type ActivityDef, type Gate, type ProjectType, type Registry } from '@digintel/core';
import { ApiError } from '@/lib/api';
import { getLifecycle } from '@/lib/registry';

export interface StageSnapshot {
  stageKey: string;
  position: number;
  required: boolean;
  activities: ActivityDef[];
  gates: Gate[];
  expectedDeliverables: string[];
}

/** 项目创建时按类型绑定的生命周期模板生成阶段快照；模板后续升级不影响在途项目 */
export function buildStageSnapshots(registry: Registry, type: ProjectType): StageSnapshot[] {
  const lifecycle = getLifecycle(registry, type);
  return lifecycle.stages.map((ts, position) => {
    const override = type.stage_overrides[ts.stage_key];
    return {
      stageKey: ts.stage_key,
      position,
      required: ts.required,
      activities: resolveActivities(registry, type, ts.stage_key),
      gates: override?.gates ?? ts.gates,
      expectedDeliverables: override?.expected_deliverables ?? ts.expected_deliverables,
    };
  });
}

/** 某阶段允许出现的全部活动 key：通用活动 ∪ 类型专属活动（不含已在快照中的） */
export function candidateActivities(registry: Registry, type: ProjectType, stageKey: string, current: ActivityDef[]): ActivityDef[] {
  const all = resolveActivities(registry, type, stageKey);
  const present = new Set(current.map((a) => a.key));
  return all.filter((a) => !present.has(a.key));
}

export interface StagePatchInput {
  skip?: boolean;
  restore?: boolean;
  reason?: string;
  addActivities?: string[];
  removeActivities?: string[];
}

export interface StageTailoringState {
  required: boolean;
  status: 'pending' | 'active' | 'done' | 'skipped';
  activities: ActivityDef[];
  tailoringReason: string | null;
}

export interface StageTailoringResult {
  status: 'pending' | 'active' | 'done' | 'skipped';
  activities: ActivityDef[];
  tailoringReason: string | null;
}

/** 应用裁剪：跳过 / 恢复 / 增删活动；违反规则抛 422 */
export function applyStagePatch(stage: StageTailoringState, patch: StagePatchInput, candidates: ActivityDef[]): StageTailoringResult {
  if (patch.skip && patch.restore) throw new ApiError(422, 'STAGE_CONFLICT', 'skip 与 restore 不能同时指定');
  if (patch.skip) {
    if (stage.required) throw new ApiError(422, 'STAGE_REQUIRED', '必选阶段不可跳过');
    if (stage.status === 'active') throw new ApiError(422, 'STAGE_ACTIVE', '进行中的阶段不可跳过，请先完成或重新打开');
    return { status: 'skipped', activities: stage.activities, tailoringReason: patch.reason?.trim() || '裁剪为可选阶段' };
  }
  if (patch.restore) {
    if (stage.status !== 'skipped') throw new ApiError(422, 'STAGE_NOT_SKIPPED', '仅已跳过的阶段可恢复');
    return { status: 'pending', activities: stage.activities, tailoringReason: null };
  }

  let activities = stage.activities;
  if (patch.addActivities?.length) {
    const pool = new Map(candidates.map((a) => [a.key, a]));
    for (const key of patch.addActivities) {
      const def = pool.get(key);
      if (!def) throw new ApiError(422, 'ACTIVITY_UNKNOWN', `活动 ${key} 不适用于该阶段`);
      activities = [...activities, def];
    }
  }
  if (patch.removeActivities?.length) {
    const remove = new Set(patch.removeActivities);
    activities = activities.filter((a) => !remove.has(a.key));
    if (activities.length === 0) throw new ApiError(422, 'ACTIVITY_EMPTY', '阶段至少保留一个活动');
  }
  return { status: stage.status, activities, tailoringReason: patch.reason?.trim() || stage.tailoringReason };
}

export type TransitionAction = 'start' | 'complete' | 'reopen';

export function nextStageStatus(status: StageTailoringState['status'], action: TransitionAction): StageTailoringState['status'] {
  const key = `${status}:${action}`;
  switch (key) {
    case 'pending:start':
    case 'done:reopen':
      return 'active';
    case 'active:complete':
      return 'done';
    case 'skipped:start':
      throw new ApiError(422, 'STAGE_SKIPPED', '阶段已跳过，请先恢复');
    case 'skipped:complete':
      throw new ApiError(422, 'STAGE_SKIPPED', '阶段已跳过，无法完成');
    case 'done:start':
      throw new ApiError(422, 'STAGE_DONE', '阶段已完成，如需继续请使用 reopen');
    default:
      throw new ApiError(422, 'STAGE_TRANSITION', `不允许的状态流转：${status} → ${action}`);
  }
}

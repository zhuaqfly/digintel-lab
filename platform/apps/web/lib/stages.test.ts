// 阶段快照与裁剪规则（纯函数）
import { beforeAll, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import type { ActivityDef, ProjectType, Registry } from '@digintel/core';

process.env.DIGINTEL_CAPABILITIES_DIR = fileURLToPath(new URL('../../../capabilities/', import.meta.url));

import { ApiError } from '@/lib/api';
import { getProjectType, getRegistry } from '@/lib/registry';
import { applyStagePatch, buildStageSnapshots, candidateActivities, nextStageStatus, type StageTailoringState } from '@/lib/stages';

function expectApiError(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe(code);
    return;
  }
  throw new Error(`期望抛出 ApiError(${code})，但未抛出`);
}

const pending = (over: Partial<StageTailoringState> = {}): StageTailoringState => ({
  required: false,
  status: 'pending',
  activities: [{ key: 'a', name: 'A', process_agent: 'p', skill_hints: [] }],
  tailoringReason: null,
  ...over,
});

describe('stage snapshots', () => {
  let registry: Registry;
  let planning: ProjectType;

  beforeAll(async () => {
    registry = (await getRegistry()).registry;
    planning = getProjectType(registry, 'transformation-top-level-planning');
  });

  it('规划型生成 5 个阶段快照，顺序与 required 与模板一致', () => {
    const snapshots = buildStageSnapshots(registry, planning);
    expect(snapshots.map((s) => s.stageKey)).toEqual(['mobilize', 'investigate', 'design', 'validate', 'deliver']);
    expect(snapshots.map((s) => s.position)).toEqual([0, 1, 2, 3, 4]);
    expect(snapshots.find((s) => s.stageKey === 'validate')!.required).toBe(false);
    expect(snapshots.find((s) => s.stageKey === 'investigate')!.required).toBe(true);
  });

  it('阶段活动 = 模板默认 ∪ 类型专属；类型覆盖的预期交付物优先生效', () => {
    const investigate = buildStageSnapshots(registry, planning).find((s) => s.stageKey === 'investigate')!;
    const keys = investigate.activities.map((a) => a.key);
    expect(keys).toContain('stakeholder-interview');
    expect(keys).toContain('maturity-assessment');
    expect(keys).toContain('data-asset-inventory');
    expect(investigate.expectedDeliverables).toContain('成熟度评估报告');
    expect(investigate.gates.length).toBeGreaterThan(0);
    investigate.activities.forEach((a) => expect(a.process_agent).toBeTruthy());
  });

  it('评估型（assessment-lifecycle）只含 mobilize / investigate / deliver', () => {
    const assessment = getProjectType(registry, 'dcmm-maturity-assessment');
    expect(buildStageSnapshots(registry, assessment).map((s) => s.stageKey)).toEqual(['mobilize', 'investigate', 'deliver']);
  });

  it('candidateActivities 返回尚未加入快照的活动', () => {
    const investigate = buildStageSnapshots(registry, planning).find((s) => s.stageKey === 'investigate')!;
    const all = investigate.activities;
    expect(candidateActivities(registry, planning, 'investigate', all)).toEqual([]);
    const removed = all.find((a) => a.key === 'gap-analysis')!;
    const rest = all.filter((a) => a.key !== removed.key);
    expect(candidateActivities(registry, planning, 'investigate', rest).map((a) => a.key)).toEqual(['gap-analysis']);
  });
});

describe('applyStagePatch', () => {
  const candidates: ActivityDef[] = [
    { key: 'x', name: 'X', process_agent: 'p', skill_hints: [] },
    { key: 'y', name: 'Y', process_agent: 'p', skill_hints: [] },
  ];

  it('可选阶段可跳过并记录原因', () => {
    const r = applyStagePatch(pending(), { skip: true, reason: '客户不需要验证环节' }, candidates);
    expect(r.status).toBe('skipped');
    expect(r.tailoringReason).toBe('客户不需要验证环节');
  });

  it('跳过未填原因时使用默认文案', () => {
    expect(applyStagePatch(pending(), { skip: true }, candidates).tailoringReason).toBe('裁剪为可选阶段');
  });

  it('必选阶段不可跳过 → STAGE_REQUIRED', () => {
    expectApiError(() => applyStagePatch(pending({ required: true }), { skip: true }, candidates), 'STAGE_REQUIRED');
  });

  it('进行中的阶段不可跳过 → STAGE_ACTIVE', () => {
    expectApiError(() => applyStagePatch(pending({ status: 'active' }), { skip: true }, candidates), 'STAGE_ACTIVE');
  });

  it('仅已跳过的阶段可恢复 → 恢复后 pending 且清除原因', () => {
    expectApiError(() => applyStagePatch(pending(), { restore: true }, candidates), 'STAGE_NOT_SKIPPED');
    const r = applyStagePatch(pending({ status: 'skipped', tailoringReason: 'x' }), { restore: true }, candidates);
    expect(r.status).toBe('pending');
    expect(r.tailoringReason).toBeNull();
  });

  it('skip 与 restore 互斥 → STAGE_CONFLICT', () => {
    expectApiError(() => applyStagePatch(pending({ status: 'skipped' }), { skip: true, restore: true }, candidates), 'STAGE_CONFLICT');
  });

  it('可追加候选活动；未知活动 → ACTIVITY_UNKNOWN', () => {
    const r = applyStagePatch(pending(), { addActivities: ['x'] }, candidates);
    expect(r.activities.map((a) => a.key)).toEqual(['a', 'x']);
    expect(r.status).toBe('pending');
    expectApiError(() => applyStagePatch(pending(), { addActivities: ['nope'] }, candidates), 'ACTIVITY_UNKNOWN');
  });

  it('可移除活动，但至少保留一个 → ACTIVITY_EMPTY', () => {
    const r = applyStagePatch(pending(), { addActivities: ['x'], removeActivities: ['a'] }, candidates);
    expect(r.activities.map((a) => a.key)).toEqual(['x']);
    expectApiError(() => applyStagePatch(pending(), { removeActivities: ['a'] }, candidates), 'ACTIVITY_EMPTY');
  });
});

describe('nextStageStatus', () => {
  it('合法流转', () => {
    expect(nextStageStatus('pending', 'start')).toBe('active');
    expect(nextStageStatus('active', 'complete')).toBe('done');
    expect(nextStageStatus('done', 'reopen')).toBe('active');
  });

  it('非法流转返回明确错误码', () => {
    expectApiError(() => nextStageStatus('skipped', 'start'), 'STAGE_SKIPPED');
    expectApiError(() => nextStageStatus('skipped', 'complete'), 'STAGE_SKIPPED');
    expectApiError(() => nextStageStatus('done', 'start'), 'STAGE_DONE');
    expectApiError(() => nextStageStatus('pending', 'complete'), 'STAGE_TRANSITION');
    expectApiError(() => nextStageStatus('active', 'start'), 'STAGE_TRANSITION');
  });
});

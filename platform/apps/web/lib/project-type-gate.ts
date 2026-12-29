// 项目类型模板硬门禁：阶段快照里每个活动的 skill_hints 都须解析到 Skill，且该 Skill 最近一次评测满足发布门禁
// （评测版本与生效版本一致 / 失败用例数 / 均分）；知识检索回归同样须满足门禁（未通过时所有类型一并阻断）；未全部通过时不能基于该类型启动新项目
import { resolveHint, type ContentCatalog, type ProjectType, type Registry } from '@digintel/core';
import { getEffectiveCatalog } from '@/lib/capabilities';
import { loadLatestEvals, type EvalBrief } from '@/lib/capability-catalog';
import { evaluateGate, evaluateRetrievalGate, loadGateConfig, loadRetrievalGateInput, type EvalSummaryRow, type GateConfig, type GateResult, type RetrievalGateInput } from '@/lib/marketplace';
import { RETRIEVAL_EVAL_ID } from '@/lib/kb/retrieval-eval';
import { getRegistry } from '@/lib/registry';
import { buildStageSnapshots, type StageSnapshot } from '@/lib/stages';

/** 单条未通过项：skillId 为 null 表示非 Skill 项（hint 未解析到 Skill，或 hint = retrieval 的知识检索回归门禁） */
export interface GateFailure {
  skillId: string | null;
  hint: string;
  reason: string;
}

export interface TypeGateResult {
  ok: boolean;
  /** 未通过原因（ok = false 时非空），与 failures 一一对应 */
  reasons: string[];
  failures: GateFailure[];
}

/** 纯函数：按阶段快照逐活动检查 hint Skill，同一 Skill 只报一次 */
export function checkHintSkillGate(snapshots: StageSnapshot[], catalog: ContentCatalog, latestEvals: Map<string, EvalSummaryRow>, config: GateConfig): TypeGateResult {
  const failures: GateFailure[] = [];
  const seen = new Set<string>();
  for (const snapshot of snapshots) {
    for (const activity of snapshot.activities) {
      for (const hint of activity.skill_hints) {
        const skillId = resolveHint(catalog, hint);
        if (!skillId) {
          failures.push({ skillId: null, hint, reason: `阶段「${snapshot.stageKey}」活动「${activity.name}」的 Skill 提示「${hint}」未找到对应 Skill` });
          continue;
        }
        if (seen.has(skillId)) continue;
        seen.add(skillId);
        const skill = catalog.skills.get(skillId);
        const result = evaluateGate({ kind: 'skill', capabilityId: skillId, version: skill?.version ?? '', latestEval: latestEvals.get(skillId) ?? null, issues: [], config });
        if (!result.ok) failures.push({ skillId, hint, reason: `Skill「${skill?.name ?? skillId}」（${activity.name}）：${result.reason}` });
      }
    }
  }
  return { ok: failures.length === 0, reasons: failures.map((f) => f.reason), failures };
}

export interface GateContext {
  catalog: ContentCatalog;
  latestEvals: Map<string, EvalBrief>;
  config: GateConfig;
  /** 知识检索回归门禁输入（最近一次运行 + 当前用例数） */
  retrieval: RetrievalGateInput;
}

/** 门禁所需上下文：生效目录（目录 + active 发布快照）+ 最近评测 + 检索回归 + 门禁阈值；批量检查多个类型时复用 */
export async function loadGateContext(): Promise<GateContext> {
  const [catalog, latestEvals, config, retrieval] = await Promise.all([getEffectiveCatalog(), loadLatestEvals(), loadGateConfig(), loadRetrievalGateInput()]);
  return { catalog, latestEvals, config, retrieval };
}

/** 计算项目类型当前的门禁结果：各活动 hint Skill 的评测门禁 + 知识检索回归门禁（后者未通过时追加一条 skillId = null 的失败项） */
export async function evaluateProjectTypeGate(registry: Registry, type: ProjectType, ctx?: GateContext): Promise<TypeGateResult> {
  const c = ctx ?? (await loadGateContext());
  const result = checkHintSkillGate(buildStageSnapshots(registry, type), c.catalog, c.latestEvals, c.config);
  const retrieval = evaluateRetrievalGate(c.retrieval, c.config);
  if (!retrieval.ok && retrieval.reason) {
    result.failures.push({ skillId: null, hint: RETRIEVAL_EVAL_ID, reason: retrieval.reason });
    result.reasons.push(retrieval.reason);
    result.ok = false;
  }
  return result;
}

/** 汇总为面向用户的说明 */
export function formatGateReasons(typeName: string, reasons: string[]): string {
  return `项目类型「${typeName}」的评测门禁未通过，暂不能启动项目，请先修复并通过评测或检索回归：${reasons.join('；')}`;
}

/** 单个 Skill 的发布门禁视角（评测页用）：最近评测、是否过门禁、因它被阻断的 active 项目类型 */
export interface SkillGateStatus {
  id: string;
  name: string;
  latest: EvalBrief | null;
  gate: GateResult;
  blockedTypes: { id: string; name: string; reason: string }[];
}

/** 全部非 internal Skill 的门禁状态（一次加载上下文，供 /admin/evals 的「阻断的项目类型」列） */
export async function loadSkillGateStatuses(ctx?: GateContext): Promise<SkillGateStatus[]> {
  const [{ registry }, c] = await Promise.all([getRegistry(), ctx ?? loadGateContext()]);
  const active = [...registry.projectTypes.values()].filter((t) => t.status === 'active');
  const gates = await Promise.all(active.map((t) => evaluateProjectTypeGate(registry, t, c)));
  const blocked = new Map<string, SkillGateStatus['blockedTypes']>();
  active.forEach((type, i) => {
    for (const f of gates[i].failures) {
      if (!f.skillId) continue;
      const list = blocked.get(f.skillId) ?? [];
      list.push({ id: type.id, name: type.name, reason: f.reason });
      blocked.set(f.skillId, list);
    }
  });
  return [...c.catalog.skills.values()]
    .filter((s) => !s.internal)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    .map((skill) => ({
      id: skill.id,
      name: skill.name,
      latest: c.latestEvals.get(skill.id) ?? null,
      gate: evaluateGate({ kind: 'skill', capabilityId: skill.id, version: skill.version, latestEval: c.latestEvals.get(skill.id) ?? null, issues: [], config: c.config }),
      blockedTypes: blocked.get(skill.id) ?? [],
    }));
}

/** 知识检索回归门禁视角（评测页用）：最近运行 / 当前用例数 / 是否过门禁 / 因它被阻断的 active 项目类型（未通过时为全部） */
export interface RetrievalGateStatus {
  latest: EvalSummaryRow | null;
  caseCount: number;
  gate: GateResult;
  blockedTypes: { id: string; name: string }[];
}

export async function loadRetrievalGateStatus(ctx?: GateContext): Promise<RetrievalGateStatus> {
  const [{ registry }, c] = await Promise.all([getRegistry(), ctx ?? loadGateContext()]);
  const gate = evaluateRetrievalGate(c.retrieval, c.config);
  return {
    latest: c.retrieval.latest,
    caseCount: c.retrieval.caseCount,
    gate,
    blockedTypes: gate.ok ? [] : [...registry.projectTypes.values()].filter((t) => t.status === 'active').map((t) => ({ id: t.id, name: t.name })),
  };
}

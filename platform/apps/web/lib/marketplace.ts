// 能力市场：发布门禁（评测结果 + 知识检索回归）、发布状态机（draft → gray → active → rolled_back / retired）、灰度分桶
import { prisma } from '@digintel/db';
import { loadRetrievalCases } from '@digintel/eval';
import { ApiError, toJson } from '@/lib/api';
import { scanCapabilityRefs } from '@/lib/capability-catalog';
import { loadEvalCaseCounts, retrievalCasesDir } from '@/lib/eval-cases';
import { RETRIEVAL_CONFIG_PREFIX, RETRIEVAL_CORPUS_PREFIX, RETRIEVAL_EVAL_ID, RETRIEVAL_STAMP_SEPARATOR, retrievalHitIds } from '@/lib/kb/retrieval-eval';
import { getRegistry } from '@/lib/registry';
import { getSettings, type AppSettings } from '@/lib/settings';

export const RELEASE_STATUS = {
  draft: 'draft',
  gray: 'gray',
  active: 'active',
  rolled_back: 'rolled_back',
  retired: 'retired',
} as const;
export type ReleaseStatus = (typeof RELEASE_STATUS)[keyof typeof RELEASE_STATUS];
export type ReleaseKind = 'skill' | 'agent';
export type ReleaseAction = 'publish' | 'gray' | 'activate' | 'rollback' | 'retire';

export const RELEASE_ACTIONS: ReleaseAction[] = ['publish', 'gray', 'activate', 'rollback', 'retire'];

/** 灰度缺省比例（action = gray 且未指定 grayPercent 时） */
export const DEFAULT_GRAY_PERCENT = 10;

// ── 发布门禁 ─────────────────────────────────────────────────────────────────

export interface GateConfig {
  minScore: number;
  maxFailed: number;
}

/** 门禁阈值：/admin/settings（DB）优先，其次 .env */
export const loadGateConfig = async (): Promise<GateConfig> => (await getSettings()).gates;

export interface EvalSummaryRow {
  id: string;
  passed: number;
  failed: number;
  avgScore: number;
  skillVersion: string | null;
}

export interface GateInput {
  kind: ReleaseKind;
  capabilityId: string;
  /** 待发布版本（目录版本）；skill 需与最近一次评测的 skillVersion 一致 */
  version: string;
  latestEval: EvalSummaryRow | null;
  /** registry:check 的问题列表；agent 以「无该 Agent 相关问题」为门禁 */
  issues: { code: string; file: string; message: string }[];
  config: GateConfig;
}

export interface GateResult {
  ok: boolean;
  /** 未通过原因（ok = false 时必有） */
  reason?: string;
}

/** 发布门禁：skill 看最近一次评测（失败数 / 均分 / 版本一致）；agent 无评测集，看目录检查 */
export function evaluateGate(input: GateInput): GateResult {
  const config = input.config;
  if (input.kind === 'agent') {
    const related = input.issues.filter((i) => i.file.includes(`agents/${input.capabilityId}`) || i.message.includes(`「${input.capabilityId}」`));
    if (related.length) return { ok: false, reason: `registry:check 存在与 Agent「${input.capabilityId}」相关的问题：${related.map((i) => `[${i.code}] ${i.message}`).join('；')}` };
    return { ok: true };
  }
  const evalRun = input.latestEval;
  if (!evalRun) return { ok: false, reason: `Skill「${input.capabilityId}」尚无评测记录，请先运行评测` };
  if (evalRun.skillVersion !== input.version) return { ok: false, reason: `评测版本不匹配：评测时为 ${evalRun.skillVersion ?? '—'}，待发布为 ${input.version}，请基于当前版本重新评测` };
  if (evalRun.failed > config.maxFailed) return { ok: false, reason: `评测未通过用例 ${evalRun.failed} 条（门禁要求 ≤ ${config.maxFailed}）` };
  if (evalRun.avgScore < config.minScore) return { ok: false, reason: `评测均分 ${evalRun.avgScore.toFixed(2)} 低于门禁 ${config.minScore}` };
  return { ok: true };
}

export interface RetrievalGateInput {
  /** 最近一次知识检索回归运行（EvalRun.skillId = retrieval，skillVersion = cfg:<运行时检索配置指纹>|kb:<运行时命中条目的内容指纹>） */
  latest: EvalSummaryRow | null;
  /** 当前检索回归用例数；0 = 尚无用例，不设门禁 */
  caseCount: number;
  /** 当前检索配置指纹（见 retrievalConfigFingerprint） */
  fingerprint: string;
  /** 最近一次运行所命中条目的当前内容指纹（见 retrievalCorpusFingerprint） */
  corpusFingerprint: string;
}

/** 检索配置指纹：对影响检索结果的配置（检索条数 / 同义词 / 条目类型权重 / 向量权重 / embedding 模型）做稳定哈希（FNV-1a，见 hashString）；任一项变更即不同 */
export function retrievalConfigFingerprint(knowledge: AppSettings['knowledge'], embeddingModel: string): string {
  return hashString(JSON.stringify({ topK: knowledge.topK, synonyms: knowledge.synonyms, kindWeights: knowledge.kindWeights, vectorWeight: knowledge.vectorWeight, embeddingModel })).toString(16).padStart(8, '0');
}

/** 参与命中条目内容指纹的条目字段 */
export interface CorpusFingerprintItem {
  id: string;
  title: string;
  contentHash: string;
}

/**
 * 命中条目内容指纹：只对某次检索回归实际命中（出现在任一用例 topK 结果中）的知识条目，按 id 排序后的 [id, 标题, 内容哈希] 做稳定哈希；
 * 任一命中条目被删除 / 内容或标题（参与打分）变更即不同。未命中的条目不影响该次回归结果，不参与指纹，避免无关的知识更新触发重跑。
 */
export function retrievalCorpusFingerprint(items: CorpusFingerprintItem[]): string {
  const sorted = [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return hashString(JSON.stringify(sorted.map((i) => [i.id, i.title, i.contentHash]))).toString(16).padStart(8, '0');
}

/** 运行后自动重跑的提示：知识 / 用例 / 检索配置变更导致的阻断，除手动运行外服务下次启动（全局索引后）也会自动重跑 */
const RERUN_HINT = '请重新运行检索回归（服务下次启动时也会自动重跑）';

/**
 * 最近一次检索回归已过期的原因（有效时返回 null）：无运行记录、用例数与最近一次运行不一致（增删用例后须重跑）、
 * 运行时检索配置指纹与当前不一致（修改检索条数 / 同义词 / 类型权重 / 向量权重 / embedding 模型后须重跑）、运行时命中条目的内容指纹与当前不一致（命中的知识条目被修改 / 删除后须重跑）。
 * 启动索引后的自动重跑据此判断是否仍需运行；质量判定（失败数 / 均分）不算过期——内容未变时重跑结果相同。
 */
export function retrievalStaleReason(input: RetrievalGateInput): string | null {
  const run = input.latest;
  if (!run) return '知识检索回归尚无运行记录，请先在评测页运行检索回归（服务启动时也会自动运行）';
  const runTotal = run.passed + run.failed;
  if (runTotal !== input.caseCount) return `知识检索回归用例已变更（最近一次运行 ${runTotal} 条，当前 ${input.caseCount} 条），${RERUN_HINT}`;
  // 运行戳形如 cfg:<检索配置指纹>|kb:<命中条目内容指纹>；缺少 kb 段的旧运行无法证明命中条目未变更，按已变更处理
  const [cfgPart, kbPart] = (run.skillVersion ?? '').split(RETRIEVAL_STAMP_SEPARATOR);
  if (cfgPart !== RETRIEVAL_CONFIG_PREFIX + input.fingerprint) return `知识检索回归的检索配置（检索条数 / 同义词 / 条目类型权重 / 向量权重 / Embedding 模型）与当前不一致，${RERUN_HINT}`;
  if (kbPart !== RETRIEVAL_CORPUS_PREFIX + input.corpusFingerprint) return `知识检索回归命中的知识条目在运行后已被修改或删除（或旧运行缺少内容指纹记录），${RERUN_HINT}`;
  return null;
}

/** 最近一次检索回归是否已过期（见 retrievalStaleReason）；无用例视为未过期 */
export function isRetrievalRunStale(input: RetrievalGateInput): boolean {
  return input.caseCount > 0 && retrievalStaleReason(input) !== null;
}

/**
 * 知识检索回归门禁（与 Skill 评测共用阈值）：无用例放行；否则最近一次运行须未过期（见 retrievalStaleReason），
 * 且失败数 ≤ maxFailed、均分 ≥ minScore。未通过时阻断全部项目类型启动与所有能力发布。
 */
export function evaluateRetrievalGate(input: RetrievalGateInput, config: GateConfig): GateResult {
  if (input.caseCount === 0) return { ok: true };
  const stale = retrievalStaleReason(input);
  if (stale) return { ok: false, reason: stale };
  const run = input.latest!;
  if (run.failed > config.maxFailed) return { ok: false, reason: `知识检索回归未通过用例 ${run.failed} 条（门禁要求 ≤ ${config.maxFailed}）` };
  if (run.avgScore < config.minScore) return { ok: false, reason: `知识检索回归均分 ${run.avgScore.toFixed(2)} 低于门禁 ${config.minScore}` };
  return { ok: true };
}

/** 当前检索配置指纹 + hitIds（某次检索回归实际命中的条目 id，见 retrievalHitIds）这些条目的当前内容指纹；运行后落库与门禁加载须传同一组 id */
export async function loadRetrievalFingerprints(hitIds: string[]): Promise<{ fingerprint: string; corpusFingerprint: string }> {
  const [settings, items] = await Promise.all([
    getSettings(),
    prisma.knowledgeItem.findMany({ where: { id: { in: hitIds } }, select: { id: true, title: true, contentHash: true } }),
  ]);
  return { fingerprint: retrievalConfigFingerprint(settings.knowledge, settings.llm.embeddingModel), corpusFingerprint: retrievalCorpusFingerprint(items) };
}

/** 检索门禁输入：最近一次检索回归运行 + 当前用例数 + 当前检索配置指纹 + 该次运行命中条目的当前内容指纹 */
export async function loadRetrievalGateInput(): Promise<RetrievalGateInput> {
  const row = await prisma.evalRun.findFirst({ where: { skillId: RETRIEVAL_EVAL_ID }, orderBy: { createdAt: 'desc' }, select: { id: true, passed: true, failed: true, avgScore: true, skillVersion: true, results: true } });
  const [cases, fingerprints] = await Promise.all([loadRetrievalCases(retrievalCasesDir()), loadRetrievalFingerprints(retrievalHitIds(row?.results))]);
  const latest = row ? { id: row.id, passed: row.passed, failed: row.failed, avgScore: row.avgScore, skillVersion: row.skillVersion } : null;
  return { latest, caseCount: cases.length, ...fingerprints };
}

// ── 状态机 ───────────────────────────────────────────────────────────────────

/**
 * 发布状态流转（返回目标状态；非法流转抛 409 INVALID_RELEASE_STATE）：
 * - publish：draft → active（grayPercent 为空或 0）或 gray（grayPercent > 0）
 * - gray：draft | gray → gray（可调整比例）
 * - activate：gray → active（旧 active 由 transitionRelease 标记 rolled_back）
 * - rollback：active → rolled_back（上一 active 由 transitionRelease 重新激活）
 * - retire：draft | gray | active → retired（终态）
 */
export function nextReleaseStatus(status: string, action: ReleaseAction, grayPercent?: number): ReleaseStatus {
  const S = RELEASE_STATUS;
  const from = status as ReleaseStatus;
  let next: ReleaseStatus | null = null;
  switch (action) {
    case 'publish':
      if (from === S.draft) next = grayPercent && grayPercent > 0 ? S.gray : S.active;
      break;
    case 'gray':
      if (from === S.draft || from === S.gray) next = S.gray;
      break;
    case 'activate':
      if (from === S.gray) next = S.active;
      break;
    case 'rollback':
      if (from === S.active) next = S.rolled_back;
      break;
    case 'retire':
      if (([S.draft, S.gray, S.active] as ReleaseStatus[]).includes(from)) next = S.retired;
      break;
  }
  if (!next) throw new ApiError(409, 'INVALID_RELEASE_STATE', `发布状态 ${status} 不允许操作 ${action}`);
  return next;
}

// ── 灰度分桶 ─────────────────────────────────────────────────────────────────

/** FNV-1a 32 位哈希（确定性，跨进程稳定） */
export function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 项目是否落入灰度桶：hash(capabilityId:projectId) % 100 < percent */
export function inGray(capabilityId: string, projectId: string, percent: number): boolean {
  if (percent <= 0) return false;
  if (percent >= 100) return true;
  return hashString(`${capabilityId}:${projectId}`) % 100 < percent;
}

// ── 数据访问 ─────────────────────────────────────────────────────────────────

export type ReleaseRow = {
  id: string;
  kind: string;
  capabilityId: string;
  version: string;
  status: string;
  grayPercent: number;
  notes: string | null;
  evalRunId: string | null;
  releasedById: string;
  createdAt: Date;
  activatedAt: Date | null;
};

export interface CapabilityRow {
  kind: ReleaseKind;
  capabilityId: string;
  name: string;
  description: string;
  /** 目录中的版本（下次发布将使用的版本号） */
  catalogVersion: string;
  /** 元阶段 key（skill；空表示全阶段）；agent 为其参与活动的阶段 */
  stages: string[];
  /** 专业域 id（skill 跨域通用 / 通用过程 Agent 为 null） */
  domain: string | null;
  /** 评测用例数（agent 恒为 0） */
  evalCases: number;
  active: { id: string; version: string; activatedAt: Date | null } | null;
  gray: { id: string; version: string; grayPercent: number } | null;
  /** 尚未发布的草稿（与目录版本一致时可直接发布） */
  draft: { id: string; version: string } | null;
  latestEval: (EvalSummaryRow & { createdAt: Date }) | null;
  releaseCount: number;
}

/** 目录 skills + agents 联合发布记录与最近评测 */
export async function listCapabilities(): Promise<CapabilityRow[]> {
  const { registry, catalog } = await getRegistry();
  const [releases, evals, caseCounts] = await Promise.all([
    prisma.capabilityRelease.findMany({ orderBy: { createdAt: 'desc' } }),
    prisma.evalRun.findMany({ orderBy: { createdAt: 'desc' }, take: 2000, select: { id: true, skillId: true, passed: true, failed: true, avgScore: true, skillVersion: true, createdAt: true } }),
    loadEvalCaseCounts(),
  ]);
  const latestEvalBySkill = new Map<string, (EvalSummaryRow & { createdAt: Date })>();
  for (const e of evals) {
    if (!latestEvalBySkill.has(e.skillId)) latestEvalBySkill.set(e.skillId, { id: e.id, passed: e.passed, failed: e.failed, avgScore: e.avgScore, skillVersion: e.skillVersion, createdAt: e.createdAt });
  }
  const refs = scanCapabilityRefs(registry, catalog);
  const agentStages = (id: string) => [...new Set([...(refs.get(`agent:${id}`)?.activities.values() ?? [])].map((a) => a.stageKey))];
  const rows: CapabilityRow[] = [];
  const push = (kind: ReleaseKind, id: string, meta: { name: string; description: string; version: string }, domain: string | null, stages: string[]) => {
    const own = releases.filter((r) => r.kind === kind && r.capabilityId === id);
    const active = own.find((r) => r.status === RELEASE_STATUS.active);
    const gray = own.find((r) => r.status === RELEASE_STATUS.gray);
    const draft = own.find((r) => r.status === RELEASE_STATUS.draft);
    rows.push({
      kind,
      capabilityId: id,
      name: meta.name,
      description: meta.description,
      catalogVersion: meta.version,
      stages,
      domain,
      evalCases: kind === 'skill' ? (caseCounts.get(id) ?? 0) : 0,
      active: active ? { id: active.id, version: active.version, activatedAt: active.activatedAt } : null,
      gray: gray ? { id: gray.id, version: gray.version, grayPercent: gray.grayPercent } : null,
      draft: draft ? { id: draft.id, version: draft.version } : null,
      latestEval: kind === 'skill' ? (latestEvalBySkill.get(id) ?? null) : null,
      releaseCount: own.length,
    });
  };
  // internal 平台工具不参与发布管理
  for (const s of catalog.skills.values()) if (!s.internal) push('skill', s.id, s, s.domain, s.stages);
  for (const a of catalog.agents.values()) push('agent', a.id, a, a.domainId, agentStages(a.id));
  return rows;
}

export function serializeRelease(r: ReleaseRow & { releasedBy?: { name: string } | null }) {
  return {
    id: r.id,
    kind: r.kind,
    capabilityId: r.capabilityId,
    version: r.version,
    status: r.status,
    grayPercent: r.grayPercent,
    notes: r.notes,
    evalRunId: r.evalRunId,
    releasedById: r.releasedById,
    releasedByName: r.releasedBy?.name ?? null,
    createdAt: r.createdAt,
    activatedAt: r.activatedAt,
  };
}

/** 创建或复用草稿：快照取自当前目录内容（复用时刷新快照）；同版本已非草稿则 409 */
export async function createDraftRelease(input: { kind: ReleaseKind; capabilityId: string; version: string; snapshot: { name: string; description: string; body: string }; notes?: string; userId: string }): Promise<ReleaseRow> {
  const where = { kind_capabilityId_version: { kind: input.kind, capabilityId: input.capabilityId, version: input.version } };
  const existing = await prisma.capabilityRelease.findUnique({ where });
  if (existing) {
    // 草稿可直接刷新；已回滚 / 已停用的版本允许重新发布（重置为草稿）；其余状态需提升目录版本号
    const rePublishable = [RELEASE_STATUS.rolled_back, RELEASE_STATUS.retired] as ReleaseStatus[];
    if (existing.status !== RELEASE_STATUS.draft && !rePublishable.includes(existing.status as ReleaseStatus)) throw new ApiError(409, 'RELEASE_EXISTS', `版本 ${input.version} 已发布（状态 ${existing.status}），请提升目录版本号后再发布`);
    return prisma.capabilityRelease.update({
      where: { id: existing.id },
      data: { status: RELEASE_STATUS.draft, snapshot: toJson(input.snapshot), notes: input.notes ?? existing.notes, grayPercent: 0, activatedAt: null },
    });
  }
  return prisma.capabilityRelease.create({
    data: { kind: input.kind, capabilityId: input.capabilityId, version: input.version, snapshot: toJson(input.snapshot), notes: input.notes, releasedById: input.userId },
  });
}

/**
 * 执行状态流转（事务）：
 * - 进入 active：同能力其它 active → rolled_back
 * - 进入 gray：同能力已有其它灰度版本则 409
 * - rollback：目标 → rolled_back，最近一个曾激活的 rolled_back 重新激活
 * 全部写 AuditLog。
 */
export async function transitionRelease(input: { release: ReleaseRow; action: ReleaseAction; grayPercent?: number; evalRunId?: string | null; userId: string }): Promise<{ release: ReleaseRow; restored: ReleaseRow | null }> {
  const { release, action, userId } = input;
  const next = nextReleaseStatus(release.status, action, input.grayPercent);
  const { kind, capabilityId } = release;
  const grayPercent = next === RELEASE_STATUS.gray ? (input.grayPercent ?? (release.status === RELEASE_STATUS.gray ? release.grayPercent : DEFAULT_GRAY_PERCENT)) : 0;
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    let restored: ReleaseRow | null = null;
    if (next === RELEASE_STATUS.gray) {
      const conflict = await tx.capabilityRelease.findFirst({ where: { kind, capabilityId, status: RELEASE_STATUS.gray, id: { not: release.id } } });
      if (conflict) throw new ApiError(409, 'GRAY_CONFLICT', `已有灰度版本 ${conflict.version}，请先将其全量或停用`);
    }
    if (action === 'rollback') {
      const previous = await tx.capabilityRelease.findFirst({ where: { kind, capabilityId, status: RELEASE_STATUS.rolled_back, activatedAt: { not: null }, id: { not: release.id } }, orderBy: { activatedAt: 'desc' } });
      if (previous) restored = await tx.capabilityRelease.update({ where: { id: previous.id }, data: { status: RELEASE_STATUS.active } });
    }
    const updated = await tx.capabilityRelease.update({
      where: { id: release.id },
      data: { status: next, grayPercent, evalRunId: input.evalRunId ?? release.evalRunId, activatedAt: next === RELEASE_STATUS.active && !release.activatedAt ? now : undefined },
    });
    await tx.auditLog.create({
      data: { userId, action: `release.${action}`, target: `${kind}:${capabilityId}@${release.version}`, detail: toJson({ releaseId: release.id, from: release.status, to: next, grayPercent, restoredId: restored?.id ?? null }) },
    });
    return { release: updated, restored };
  });
}

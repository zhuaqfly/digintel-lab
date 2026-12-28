"use client";

// 能力目录（管理员）：Skill / Agent 按 咨询旅程阶段（与「我的项目」同一横轴）× 专业域 组织；
// 卡片标注交付元阶段、评测状态与生效版本（来自发布快照），点击在右侧抽屉查看详情（输入 / 输出 / 方法正文 / 引用关系 / 发布状态），并可直接运行评测；发布动作在「发布管理」
import Link from "next/link";
import { PageHeader } from "@/components/shell/PageHeader";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { MarkdownView } from "@/components/MarkdownView";
import { domainColor } from "@/components/projects/project-journey";
import {
  streamEvalRun,
  type CaseRow,
  type RunRow,
} from "@/lib/eval-run-client";
import {
  JOURNEY_STAGES,
  compareDomains,
  engagementLabel,
  journeyStagesOf,
} from "@/lib/journey";

interface EvalBrief {
  id: string;
  passed: number;
  failed: number;
  avgScore: number;
  skillVersion: string | null;
  createdAt: string;
}
interface ActivityRef {
  projectTypeId: string;
  projectTypeName: string;
  stageKey: string;
  activityKey: string;
  activityName: string;
  /** 活动执行 Agent id */
  agentId: string;
}
interface ReleaseState {
  /** 全量版本：对所有项目生效 */
  active: { version: string } | null;
  /** 灰度版本：仅对落入灰度桶的项目生效（优先于 active） */
  gray: { version: string; grayPercent: number } | null;
  draft: { version: string } | null;
}
interface CatalogRow {
  kind: "skill" | "agent";
  id: string;
  name: string;
  description: string;
  version: string;
  domain: string | null;
  stages: string[];
  internal: boolean;
  evalCases: number;
  latestEval: EvalBrief | null;
  /** 在用发布状态；null = 无在用记录，线上直接使用目录内容 */
  release: ReleaseState | null;
  projectTypes: { id: string; name: string; model: string }[];
  activities: ActivityRef[];
  agents: { id: string; name: string }[];
}
interface CatalogView {
  stages: { key: string; name: string }[];
  domains: { id: string; name: string; sortOrder?: number }[];
  skills: CatalogRow[];
  agents: CatalogRow[];
}
interface SkillIo {
  name: string;
  required?: boolean;
  format?: string;
  description?: string;
}
interface Detail {
  inputs: SkillIo[];
  outputs: SkillIo[];
  body: string;
}
interface EvalState {
  running: boolean;
  cases: CaseRow[];
  run: RunRow | null;
  error: string;
}

const BADGE: Record<string, string> = {
  green: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  red: "bg-red-50 text-red-700 ring-red-200",
  amber: "bg-amber-50 text-amber-700 ring-amber-200",
  gray: "bg-slate-100 text-slate-500 ring-slate-200",
};
const badge = (tone: keyof typeof BADGE, text: string) => (
  <span
    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ${BADGE[tone]}`}
  >
    {text}
  </span>
);

/** 评测状态：无用例 / 未评测 / 待重评（评测版本落后）/ 失败 / 通过 */
function EvalBadge({ row }: { row: CatalogRow }) {
  if (row.kind !== "skill") return null;
  if (row.evalCases === 0) return badge("gray", "无用例");
  const e = row.latestEval;
  if (!e) return badge("amber", "未评测");
  if (e.skillVersion && e.skillVersion !== row.version)
    return badge("amber", "待重评");
  return e.failed > 0
    ? badge("red", `失败 ${e.failed}`)
    : badge("green", "通过");
}

/** 生效版本：灰度中 / 全量 / 线上版本落后于目录（有未发布变更）/ 未发布（直接使用目录内容） */
function ReleaseBadge({ row }: { row: CatalogRow }) {
  if (row.internal) return null;
  const r = row.release;
  if (r?.gray) return badge("amber", `灰度 v${r.gray.version}`);
  if (r?.active)
    return r.active.version === row.version
      ? badge("green", `全量 v${r.active.version}`)
      : badge("amber", `线上 v${r.active.version}`);
  return badge("gray", `目录 v${row.version}`);
}

function Chip({
  active,
  onClick,
  children,
}: {
  active?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" aria-pressed={!!active} onClick={onClick}>
      {children}
    </button>
  );
}

function IoList({ title, items }: { title: string; items: SkillIo[] }) {
  return (
    <div>
      <div className="text-xs font-medium text-slate-500">
        {title}
        {items.length ? `（${items.length}）` : ""}
      </div>
      {items.length === 0 ? (
        <p className="mt-1 text-xs text-slate-400">SKILL.md 未声明</p>
      ) : (
        <ul className="mt-1 space-y-1.5">
          {items.map((it) => (
            <li
              key={it.name}
              className="rounded border border-slate-200 px-2 py-1.5 text-xs"
            >
              <span className="font-medium text-slate-900">{it.name}</span>
              {it.required ? (
                <span className="ml-1.5 text-red-600">必需</span>
              ) : null}
              {it.format ? (
                <span className="ml-1.5 text-slate-400">{it.format}</span>
              ) : null}
              {it.description ? (
                <div className="mt-0.5 text-slate-500">{it.description}</div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 详情抽屉：概览 / 评测 / 输入输出 / 方法正文 / 引用关系 */
function DetailDrawer(props: {
  row: CatalogRow;
  stageName: Record<string, string>;
  domainName: Record<string, string>;
  detail: Detail | null;
  evalState: EvalState | null;
  /** Agent 行：其可执行的 Skill；Skill 行：执行它的 Agent 查表 */
  skills: CatalogRow[];
  agentsById: Record<string, CatalogRow>;
  onClose: () => void;
  onOpen: (row: CatalogRow) => void;
  onRunEval: () => void;
}) {
  const {
    row,
    stageName,
    domainName,
    detail,
    evalState,
    skills,
    agentsById,
    onClose,
    onOpen,
    onRunEval,
  } = props;
  const phases = journeyStagesOf(row.stages);
  const isSkill = row.kind === "skill";
  const domain = row.domain;
  const color = domain ? domainColor(domain) : null;
  const evaluable = isSkill && !row.internal && row.evalCases > 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="关闭"
        className="absolute inset-0 bg-slate-900/40"
        onClick={onClose}
      />
      <aside className="relative flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
        <header className="border-b border-slate-200 px-6 py-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                {badge("gray", isSkill ? "Skill" : "Agent")}
                <span className="font-mono">{row.id}</span>
                <span>目录 v{row.version}</span>
                <ReleaseBadge row={row} />
                {row.internal ? badge("gray", "平台内部工具") : null}
              </div>
              <h2 className="mt-1 truncate text-lg font-semibold text-slate-900">
                {row.name}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-xl leading-none text-slate-400 hover:text-slate-700"
              aria-label="关闭"
            >
              ×
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            {color && domain ? (
              <span
                className="rounded px-2 py-0.5 font-medium"
                style={{ background: color.soft, color: color.text }}
              >
                {domainName[domain] ?? domain}
              </span>
            ) : (
              <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-600">
                {isSkill ? "跨域通用" : "通用过程 Agent"}
              </span>
            )}
            {phases.length === 0 ? (
              <span className="rounded bg-indigo-50 px-2 py-0.5 text-indigo-700">
                {isSkill ? "贯穿能力：适用于旅程任意阶段" : "未关联到具体活动"}
              </span>
            ) : (
              phases.map((p) => (
                <span
                  key={p}
                  className="rounded bg-indigo-50 px-2 py-0.5 text-indigo-700"
                >
                  {engagementLabel(p)}
                  <span className="ml-1 text-indigo-400">
                    {JOURNEY_STAGES.find((j) => j.key === p)!
                      .stages.filter((s) => row.stages.includes(s))
                      .map((s) => stageName[s] ?? s)
                      .join(" · ")}
                  </span>
                </span>
              ))
            )}
          </div>
          {row.description ? (
            <p className="mt-3 text-sm leading-6 text-slate-700">
              {row.description}
            </p>
          ) : null}
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {isSkill ? (
            <section>
              <h3 className="text-sm font-semibold text-slate-900">评测</h3>
              <p className="mt-1 text-xs text-slate-500">
                用例定义在{" "}
                <code className="rounded bg-slate-100 px-1">
                  capabilities/evals/{row.id}.yaml
                </code>
                ；每条用例向模型注入本 Skill 后运行，断言全部通过且 rubric
                加权均分 ≥ 3 才算通过；发布（灰度 /
                全量）前以最近一次结果作为门禁。
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <EvalBadge row={row} />
                <span>用例 {row.evalCases} 条</span>
                {row.latestEval ? (
                  <>
                    <span>
                      · 最近：通过 {row.latestEval.passed} / 失败{" "}
                      {row.latestEval.failed}，均分{" "}
                      {row.latestEval.avgScore.toFixed(2)}
                    </span>
                    <span>· 版本 {row.latestEval.skillVersion ?? "—"}</span>
                    <span>
                      · {new Date(row.latestEval.createdAt).toLocaleString()}
                    </span>
                  </>
                ) : null}
              </p>
              <div className="mt-2 flex flex-wrap gap-2 text-xs">
                {evaluable ? (
                  <button
                    type="button"
                    disabled={evalState?.running}
                    onClick={onRunEval}
                    className="btn btn-primary"
                  >
                    {evalState?.running ? "评测运行中…" : "运行评测"}
                  </button>
                ) : null}
                <Link
                  href={`/admin/evals?skill=${row.id}`}
                  className="btn btn-ghost"
                >
                  用例明细与历史
                </Link>
              </div>
              {evalState ? (
                <div className="mt-3 rounded border border-slate-200 text-xs">
                  {evalState.error ? (
                    <p className="px-3 py-2 text-red-600">{evalState.error}</p>
                  ) : null}
                  {evalState.cases.length ? (
                    <ul className="divide-y divide-slate-100">
                      {evalState.cases.map((c) => (
                        <li
                          key={c.index}
                          className="flex items-center justify-between gap-3 px-3 py-1.5"
                        >
                          <span className="truncate text-slate-700">
                            {c.name}
                          </span>
                          <span
                            className={
                              c.passed ? "text-emerald-700" : "text-red-700"
                            }
                          >
                            {c.passed ? "通过" : "失败"} ·{" "}
                            {c.rubricScore.toFixed(1)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {evalState.run ? (
                    <p className="border-t border-slate-100 px-3 py-2 text-slate-600">
                      本次：通过 {evalState.run.passed} / 失败{" "}
                      {evalState.run.failed}，均分{" "}
                      {evalState.run.avgScore.toFixed(2)}，模型{" "}
                      {evalState.run.model}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {row.internal ? null : (
            <section>
              <h3 className="text-sm font-semibold text-slate-900">发布状态</h3>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <ReleaseBadge row={row} />
                <span>目录版本 v{row.version}</span>
                {row.release?.active ? (
                  <span>· 全量 v{row.release.active.version}</span>
                ) : null}
                {row.release?.gray ? (
                  <span>
                    · 灰度 v{row.release.gray.version}（
                    {row.release.gray.grayPercent}% 项目）
                  </span>
                ) : null}
                {row.release?.draft ? (
                  <span>· 草稿 v{row.release.draft.version}</span>
                ) : null}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                全量版本对所有项目生效，灰度版本仅对落入灰度桶的项目生效，两者皆无时直接使用目录内容；发布、回滚与停用在「能力发布」中操作。
              </p>
              <Link
                href="/admin/marketplace"
                className="mt-2 inline-block rounded bg-slate-100 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-200"
              >
                能力发布
              </Link>
            </section>
          )}

          {isSkill && detail ? (
            <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <IoList title="输入" items={detail.inputs} />
              <IoList title="输出" items={detail.outputs} />
            </section>
          ) : null}

          <section>
            <h3 className="text-sm font-semibold text-slate-900">被引用</h3>
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
              {row.projectTypes.length === 0 ? (
                <span className="text-slate-400">未被任何项目类型引用</span>
              ) : null}
              {row.projectTypes.map((t) => (
                <span
                  key={t.id}
                  className="rounded bg-slate-100 px-2 py-0.5 text-slate-700"
                  title={t.id}
                >
                  {t.name}
                  <span className="ml-1 text-slate-400">
                    {engagementLabel(t.model)}
                  </span>
                </span>
              ))}
            </div>
            {row.activities.length ? (
              <ul className="mt-2 space-y-1 text-xs text-slate-600">
                {row.activities.map((a) => (
                  <li key={`${a.projectTypeId}:${a.stageKey}:${a.activityKey}`}>
                    <span className="text-slate-400">
                      {a.projectTypeName} ›{" "}
                      {stageName[a.stageKey] ?? a.stageKey} ›
                    </span>{" "}
                    {a.activityName}
                  </li>
                ))}
              </ul>
            ) : null}
            {isSkill && row.agents.length ? (
              <p className="mt-2 text-xs text-slate-600">
                执行 Agent：
                {row.agents.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    disabled={!agentsById[a.id]}
                    onClick={() => agentsById[a.id] && onOpen(agentsById[a.id])}
                    className="ml-1.5 rounded bg-violet-50 px-2 py-0.5 text-violet-700 hover:bg-violet-100 disabled:cursor-default"
                    title={agentsById[a.id] ? "查看该 Agent" : undefined}
                  >
                    {a.name}
                  </button>
                ))}
              </p>
            ) : null}
            {isSkill && !row.internal && row.agents.length === 0 ? (
              <p className="mt-2 rounded bg-amber-50 px-2 py-1.5 text-xs text-amber-800">
                未挂载到任何
                Agent：目前只能通过知识库检索被引用，无法在项目活动中被编排执行；需在对应
                AGENT.md 的 available_skills 中声明。
              </p>
            ) : null}
            {!isSkill ? (
              <div className="mt-2 text-xs text-slate-600">
                可执行 Skill（{skills.length}）：
                {skills.length === 0 ? (
                  <span className="text-amber-700">
                    未解析到任何 Skill（available_skills
                    引用的分组或名称已失效）
                  </span>
                ) : null}
                {skills.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onOpen(s)}
                    className="ml-1.5 rounded bg-violet-50 px-2 py-0.5 text-violet-700 hover:bg-violet-100"
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            ) : null}
          </section>

          <section>
            <details open className="group rounded border border-slate-200">
              <summary className="cursor-pointer select-none px-3 py-2 text-sm font-semibold text-slate-900">
                {isSkill ? "方法论正文" : "Agent 定义正文"}（SKILL.md /
                AGENT.md）
              </summary>
              <div className="border-t border-slate-100 px-3 py-3 text-sm">
                {detail ? (
                  detail.body.trim() ? (
                    <MarkdownView>{detail.body}</MarkdownView>
                  ) : (
                    <p className="text-xs text-slate-400">正文为空</p>
                  )
                ) : (
                  <p className="text-xs text-slate-400">加载中…</p>
                )}
              </div>
            </details>
          </section>
        </div>
      </aside>
    </div>
  );
}

export default function CapabilitiesPage() {
  const [data, setData] = useState<CatalogView | null>(null);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<"skill" | "agent">("skill");
  /** 视图：矩阵（专业域 × 旅程阶段）或 挂载核对表（逐项列出所属阶段与挂载 / 执行关系） */
  const [view, setView] = useState<"matrix" | "check">("matrix");
  const [q, setQ] = useState("");
  /** 旅程阶段筛选：'' 全部；'cross' 贯穿能力；其余为旅程阶段 key */
  const [phase, setPhase] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const [selected, setSelected] = useState<CatalogRow | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [evalState, setEvalState] = useState<EvalState | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/capabilities");
      const body = await res.json();
      if (!res.ok)
        throw new Error(body?.error?.message ?? `请求失败 ${res.status}`);
      setData(body as CatalogView);
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const stageName = useMemo(
    () => Object.fromEntries((data?.stages ?? []).map((s) => [s.key, s.name])),
    [data],
  );
  const domainName = useMemo(
    () => Object.fromEntries((data?.domains ?? []).map((d) => [d.id, d.name])),
    [data],
  );

  const all = useMemo(
    () =>
      data
        ? (kind === "skill" ? data.skills : data.agents).filter(
            (r) => !r.internal,
          )
        : [],
    [data, kind],
  );
  const internal = useMemo(
    () =>
      data && kind === "skill" ? data.skills.filter((r) => r.internal) : [],
    [data, kind],
  );
  const needle = q.trim().toLowerCase();
  const matched = useMemo(
    () =>
      all.filter(
        (r) =>
          !needle ||
          r.name.toLowerCase().includes(needle) ||
          r.description.toLowerCase().includes(needle) ||
          r.id.includes(needle),
      ),
    [all, needle],
  );
  const inPhase = (r: CatalogRow, p: string) =>
    p === "cross"
      ? r.stages.length === 0
      : journeyStagesOf(r.stages).includes(p);
  const phaseCount = (p: string) => matched.filter((r) => inPhase(r, p)).length;
  const shown = matched.filter(
    (r) => (phase ? inPhase(r, phase) : true) && (!focus || r.domain === focus),
  );

  /** 矩阵行：专业域按 sort_order 排序（与「我的项目」主题行一致），跨域通用 / 通用 Agent 置底；仅列出当前有匹配能力的域 */
  const domainRows = useMemo(() => {
    const named = [...(data?.domains ?? [])]
      .sort(compareDomains)
      .map((d) => ({ id: d.id as string | null, name: d.name }));
    const rest: { id: string | null; name: string }[] = [
      { id: null, name: kind === "skill" ? "跨域通用" : "通用过程 Agent" },
    ];
    const orphans = matched
      .filter((r) => r.domain && !named.some((d) => d.id === r.domain))
      .map((r) => ({
        id: r.domain as string | null,
        name: domainName[r.domain!] ?? r.domain!,
      }));
    return [...named, ...orphans, ...rest].filter(
      (d, i, arr) =>
        arr.findIndex((x) => x.id === d.id) === i &&
        matched.some((r) => r.domain === d.id),
    );
  }, [data, matched, kind, domainName]);

  /** 打开详情：加载正文与输入输出，重置评测状态 */
  const open = useCallback(async (row: CatalogRow) => {
    setSelected(row);
    setDetail(null);
    setEvalState(null);
    try {
      const res = await fetch(
        `/api/admin/capabilities/${encodeURIComponent(row.id)}?kind=${row.kind}`,
      );
      const body = await res.json();
      if (!res.ok)
        throw new Error(body?.error?.message ?? `请求失败 ${res.status}`);
      setDetail(body as Detail);
    } catch (e) {
      setDetail({
        inputs: [],
        outputs: [],
        body: `正文加载失败：${e instanceof Error ? e.message : "未知错误"}`,
      });
    }
  }, []);

  const close = useCallback(() => setSelected(null), []);

  /** 运行当前 Skill 的评测（SSE 逐例推送），结果写入抽屉 */
  const runEval = useCallback(async () => {
    if (!selected || selected.kind !== "skill") return;
    const skillId = selected.id;
    setEvalState({ running: true, cases: [], run: null, error: "" });
    try {
      const run = await streamEvalRun(skillId, (c) =>
        setEvalState((s) => (s ? { ...s, cases: [...s.cases, c] } : s)),
      );
      setEvalState({
        running: false,
        cases: run.results.map((r, i) => ({ ...r, index: i })),
        run,
        error: "",
      });
      setData((d) =>
        d
          ? {
              ...d,
              skills: d.skills.map((s) =>
                s.id === skillId
                  ? {
                      ...s,
                      latestEval: {
                        id: run.id,
                        passed: run.passed,
                        failed: run.failed,
                        avgScore: run.avgScore,
                        skillVersion: run.skillVersion,
                        createdAt: run.createdAt,
                      },
                    }
                  : s,
              ),
            }
          : d,
      );
      setSelected((s) =>
        s && s.id === skillId
          ? {
              ...s,
              latestEval: {
                id: run.id,
                passed: run.passed,
                failed: run.failed,
                avgScore: run.avgScore,
                skillVersion: run.skillVersion,
                createdAt: run.createdAt,
              },
            }
          : s,
      );
    } catch (e) {
      setEvalState((s) => ({
        running: false,
        cases: s?.cases ?? [],
        run: null,
        error: e instanceof Error ? e.message : "评测失败",
      }));
    }
  }, [selected]);

  const stageLabels = (r: CatalogRow) =>
    r.stages.length
      ? r.stages.map((s) => stageName[s] ?? s).join(" · ")
      : kind === "skill"
        ? "全阶段通用"
        : "未关联活动";

  /** Agent → 可执行的 Skill（由 Skill.agents 反推）；Skill → 执行它的 Agent。未挂载 Agent 的 Skill 只能被知识库检索，不能在项目活动中编排执行 */
  const skillsOfAgent = useMemo(() => {
    const m: Record<string, CatalogRow[]> = {};
    for (const s of data?.skills ?? [])
      for (const a of s.agents) (m[a.id] ??= []).push(s);
    return m;
  }, [data]);
  const agentsById = useMemo(
    () =>
      Object.fromEntries((data?.agents ?? []).map((a) => [a.id, a])) as Record<
        string,
        CatalogRow
      >,
    [data],
  );
  const relation = (r: CatalogRow): { text: string; warn: boolean } => {
    if (r.kind === "skill") {
      if (r.internal)
        return { text: "平台内部工具（不参与编排）", warn: false };
      return r.agents.length
        ? {
            text: `执行 Agent：${r.agents.map((a) => a.name).join(" / ")}`,
            warn: false,
          }
        : { text: "未挂载 Agent", warn: true };
    }
    const n = (skillsOfAgent[r.id] ?? []).length;
    return n
      ? { text: `可执行 ${n} 个 Skill`, warn: false }
      : { text: "未挂载 Skill", warn: true };
  };

  /** 挂载核对：available_skills 声明的挂载关系 vs 活动实际执行关系（process_agent + skill_hints）；extra = 已挂载但无活动路由，missing = 活动由此执行但未挂载 */
  const audit = (r: CatalogRow) => {
    const usedIds = [
      ...new Set(r.activities.map((a) => a.agentId).filter(Boolean)),
    ];
    if (r.kind === "skill") {
      const mounted = r.agents;
      const used = usedIds.map((id) => ({
        id,
        name: agentsById[id]?.name ?? id,
      }));
      return {
        mounted,
        used,
        extra: mounted.filter((m) => !usedIds.includes(m.id)),
        missing: used.filter((u) => !mounted.some((m) => m.id === u.id)),
      };
    }
    const mounted = skillsOfAgent[r.id] ?? [];
    const used = (data?.skills ?? [])
      .filter((s) => s.activities.some((a) => a.agentId === r.id))
      .map((s) => ({ id: s.id, name: s.name }));
    return {
      mounted,
      used,
      extra: mounted.filter((m) => !used.some((u) => u.id === m.id)),
      missing: used.filter((u) => !mounted.some((m) => m.id === u.id)),
    };
  };
  const auditStatus = (
    r: CatalogRow,
  ): { tone: keyof typeof BADGE; text: string } => {
    const { mounted, used, extra, missing } = audit(r);
    if (missing.length)
      return {
        tone: "red",
        text: `活动执行方未挂载：${missing.map((m) => m.name).join(" / ")}`,
      };
    if (!mounted.length)
      return {
        tone: "amber",
        text: r.kind === "skill" ? "未挂载 Agent" : "未挂载 Skill",
      };
    if (extra.length)
      return {
        tone: "amber",
        text: `备用挂载（暂无活动路由）：${extra.map((m) => m.name).join(" / ")}`,
      };
    if (!used.length) return { tone: "gray", text: "暂无活动引用" };
    return { tone: "green", text: "一致" };
  };
  const openById = (id: string) => {
    const row =
      kind === "skill" ? agentsById[id] : all.find((s) => s.id === id);
    if (row) void open(row);
  };

  const card = (r: CatalogRow) => {
    const color = r.domain ? domainColor(r.domain) : null;
    return (
      <button
        type="button"
        key={r.id}
        onClick={() => void open(r)}
        className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-2 text-left shadow-sm transition hover:border-indigo-300 hover:shadow"
      >
        <div className="flex items-start justify-between gap-2">
          <span className="text-sm font-medium text-slate-900">{r.name}</span>
          <span className="flex shrink-0 flex-col items-end gap-1">
            <EvalBadge row={r} />
            <ReleaseBadge row={r} />
          </span>
        </div>
        <div className="mt-1 flex items-start gap-1.5 text-[11px] text-slate-500">
          {color ? (
            <span
              className="mt-1 inline-block h-2 w-2 shrink-0 rounded-sm"
              style={{ background: color.solid }}
            />
          ) : null}
          <span>{stageLabels(r)}</span>
        </div>
        <div
          className={`mt-1 text-[11px] leading-4 ${relation(r).warn ? "text-amber-600" : "text-slate-400"}`}
        >
          {relation(r).text}
        </div>
      </button>
    );
  };

  /** 挂载核对表：一行一个 Skill / Agent，列出所属阶段、挂载关系与活动实际执行关系 */
  const checkTable = () => {
    const statusCount = (pick: (t: keyof typeof BADGE) => boolean) =>
      shown.filter((r) => pick(auditStatus(r).tone)).length;
    const pill = (p: { id: string; name: string }, tone: string) => (
      <button
        key={p.id}
        type="button"
        onClick={() => openById(p.id)}
        className={`mb-1 mr-1 rounded px-1.5 py-0.5 hover:opacity-80 ${tone}`}
      >
        {p.name}
      </button>
    );
    return (
      <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <span>
            {kind === "skill" ? "Skill" : "Agent"} {shown.length}
          </span>
          <span className="text-emerald-700">
            一致 {statusCount((t) => t === "green")}
          </span>
          <span className="text-amber-700">
            备用挂载 / 未挂载 {statusCount((t) => t === "amber")}
          </span>
          <span className="text-red-700">
            执行方未挂载 {statusCount((t) => t === "red")}
          </span>
          <span className="text-slate-500">
            暂无活动引用 {statusCount((t) => t === "gray")}
          </span>
          <span className="text-slate-400">
            备用挂载 = 该 Agent 声明了此
            Skill，但当前没有项目活动路由到它；多域共享的 Skill 会显示多个
            Agent。
          </span>
        </div>
        <table className="w-full min-w-[1060px] text-xs">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="px-3 py-2 font-medium">
                {kind === "skill" ? "Skill" : "Agent"}
              </th>
              <th className="px-3 py-2 font-medium">专业域</th>
              <th className="px-3 py-2 font-medium">所属阶段</th>
              <th className="px-3 py-2 font-medium">生效版本</th>
              <th className="px-3 py-2 font-medium">
                {kind === "skill"
                  ? "挂载 Agent（available_skills）"
                  : "可执行 Skill（available_skills）"}
              </th>
              <th className="px-3 py-2 font-medium">
                {kind === "skill"
                  ? "活动实际执行 Agent（process_agent）"
                  : "活动实际使用的 Skill（skill_hints）"}
              </th>
              <th className="px-3 py-2 font-medium">核对</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-3 py-8 text-center text-slate-400"
                >
                  没有匹配的能力
                </td>
              </tr>
            ) : null}
            {shown.map((r) => {
              const { mounted, used } = audit(r);
              const st = auditStatus(r);
              const phases = journeyStagesOf(r.stages);
              return (
                <tr key={r.id} className="border-t border-slate-100 align-top">
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => void open(r)}
                      className="font-medium text-slate-900 hover:text-indigo-700"
                    >
                      {r.name}
                    </button>
                    <div className="font-mono text-[11px] text-slate-400">
                      {r.id}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                    {r.domain
                      ? (domainName[r.domain] ?? r.domain)
                      : kind === "skill"
                        ? "跨域通用"
                        : "通用过程"}
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {phases.length
                      ? phases.map((p) => engagementLabel(p)).join(" · ")
                      : "全阶段通用"}
                    {r.stages.length ? (
                      <div className="text-[11px] text-slate-400">
                        {stageLabels(r)}
                      </div>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <ReleaseBadge row={r} />
                  </td>
                  <td className="px-3 py-2">
                    {mounted.length ? (
                      mounted.map((m) =>
                        pill(m, "bg-violet-50 text-violet-700"),
                      )
                    ) : (
                      <span className="text-amber-700">无</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {used.length ? (
                      used.map((u) => pill(u, "bg-slate-100 text-slate-700"))
                    ) : (
                      <span className="text-slate-400">无</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">{badge(st.tone, st.text)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  const inPhaseShown = (domainId: string | null, p: string) =>
    shown.filter((r) => r.domain === domainId && inPhase(r, p));

  return (
    <div>
      <PageHeader
        title="能力目录"
        subtitle="Skill / Agent 按咨询旅程 × 专业域组织，横轴与主题行顺序同「转型咨询项目」；卡片标注评测状态与生效版本，点击查看详情；发布动作在「能力发布」。"
      />
      <details className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        <summary className="cursor-pointer font-medium text-slate-700">
          Skill、Agent 与评测的关系，以及 Skill 怎么用、怎么评测
        </summary>
        <ul className="mt-2 list-disc space-y-1 pl-4">
          <li>
            <b>Skill = 方法论</b>（SKILL.md：何时用、输入输出、步骤与模板）；
            <b>Agent = 执行角色</b>（AGENT.md），通过{" "}
            <code>available_skills</code> 声明自己会执行哪些 Skill。一个 Skill
            可被多个 Agent 执行，一个 Agent 可执行多个 Skill；未挂载 Agent 的
            Skill 不会被任何角色执行。
          </li>
          <li>
            <b>怎么用</b>：项目模板中的活动通过 <code>agent_id</code>{" "}
            指定执行角色、通过 <code>skill_hints</code>{" "}
            绑定方法论。活动执行时，系统注入所绑定 Skill
            的正文作为上下文，并由声明了该 Skill 的 Agent 执行；所有已发布 Skill
            同时进入知识库，可在对话中被检索引用。
          </li>
          <li>
            <b>怎么评测</b>：为每个 Skill 在{" "}
            <code>capabilities/evals/&lt;skill-id&gt;.yaml</code> 编写用例（输入
            + 断言 +
            rubric），在详情抽屉点「运行评测」或到工具页「评测回归」批量运行；通过标准为断言全过且
            rubric 均分 ≥ 3，发布（灰度 / 全量）前以最近一次评测结果作为门禁。
          </li>
        </ul>
      </details>
      {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}

      <div className="toolbar mt-4">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="搜索名称、描述或 id"
          className="search"
        />
        <div className="segmented">
          {(["skill", "agent"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => {
                setKind(k);
                setFocus(null);
              }}
            >
              {k === "skill" ? "Skill" : "Agent"}
              <span className="ml-1 text-slate-400">
                {data
                  ? k === "skill"
                    ? data.skills.filter((r) => !r.internal).length
                    : data.agents.length
                  : 0}
              </span>
            </button>
          ))}
        </div>
        <div className="segmented ml-auto">
          {(["matrix", "check"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
              {v === "matrix" ? "矩阵视图" : "挂载核对表"}
            </button>
          ))}
        </div>
      </div>

      <div className="segmented mt-3">
        <Chip active={phase === ""} onClick={() => setPhase("")}>
          全部 <span className="text-slate-400">{matched.length}</span>
        </Chip>
        {JOURNEY_STAGES.map((j) => (
          <Chip
            key={j.key}
            active={phase === j.key}
            onClick={() => setPhase(phase === j.key ? "" : j.key)}
          >
            {j.label} <span className="text-slate-400">{phaseCount(j.key)}</span>
          </Chip>
        ))}
        <Chip
          active={phase === "cross"}
          onClick={() => setPhase(phase === "cross" ? "" : "cross")}
        >
          贯穿能力 <span className="text-slate-400">{phaseCount("cross")}</span>
        </Chip>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {domainRows.map((d) => {
          const color = d.id
            ? domainColor(d.id)
            : { solid: "#94a3b8", soft: "#f1f5f9", text: "#334155" };
          const count = matched.filter((r) => r.domain === d.id).length;
          return (
            <button
              key={d.id ?? "null"}
              type="button"
              onClick={() => setFocus(focus === d.id ? null : d.id)}
              className={`flex items-center gap-1.5 rounded-full px-2 py-0.5 ring-1 transition ${focus === d.id ? "ring-slate-400" : "ring-transparent hover:ring-slate-200"}`}
              title={focus === d.id ? "点击取消聚焦" : "只看此专业域"}
            >
              <span
                className="inline-block h-2.5 w-2.5 rounded-full"
                style={{ background: color.solid }}
              />
              <span className="text-slate-700">{d.name}</span>
              <span className="text-slate-400">{count}</span>
            </button>
          );
        })}
      </div>

      {view === "matrix" ? (
        <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <div className="min-w-[960px]">
            <div className="flex border-b border-slate-200 bg-slate-50 text-xs">
              <div className="w-44 shrink-0 px-3 py-2 font-medium text-slate-500">
                专业域 ＼ 旅程阶段
              </div>
              {JOURNEY_STAGES.map((j, i) => (
                <div key={j.key} className="flex-1 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-indigo-600 text-[11px] font-semibold text-white">
                      {i + 1}
                    </span>
                    <span className="font-medium text-slate-900">
                      {j.label}
                    </span>
                  </div>
                  <div className="mt-1 pl-7 text-slate-500">
                    {j.stages.map((s) => stageName[s] ?? s).join(" · ")}
                  </div>
                </div>
              ))}
            </div>
            {domainRows.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-slate-400">
                没有匹配的能力
              </div>
            ) : null}
            {domainRows.map((d) => {
              const color = d.id
                ? domainColor(d.id)
                : { solid: "#94a3b8", soft: "#f1f5f9", text: "#334155" };
              return (
                <div
                  key={d.id ?? "null"}
                  className="flex border-b border-slate-100 last:border-b-0"
                >
                  <div className="w-44 shrink-0 px-3 py-2">
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full align-middle"
                      style={{ background: color.solid }}
                    />
                    <span className="ml-1.5 align-middle text-xs font-medium text-slate-900">
                      {d.name}
                    </span>
                  </div>
                  {JOURNEY_STAGES.map((j) => (
                    <div
                      key={j.key}
                      className="flex-1 space-y-2 px-2 py-2 align-top"
                    >
                      {inPhaseShown(d.id, j.key).length ? (
                        inPhaseShown(d.id, j.key).map(card)
                      ) : (
                        <div className="h-10 rounded border border-dashed border-slate-200" />
                      )}
                    </div>
                  ))}
                </div>
              );
            })}
            <div className="flex bg-slate-50">
              <div className="w-44 shrink-0 px-3 py-2 text-xs font-medium text-slate-500">
                {kind === "skill"
                  ? "贯穿能力（全阶段通用）"
                  : "通用 / 未关联活动"}
              </div>
              <div className="flex flex-1 flex-wrap gap-2 px-2 py-2">
                {shown.filter((r) => r.stages.length === 0).map(card)}
                {shown.filter((r) => r.stages.length === 0).length === 0 ? (
                  <div className="h-10 w-40 rounded border border-dashed border-slate-200" />
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : (
        checkTable()
      )}

      {internal.length ? (
        <section className="mt-6">
          <h2 className="text-sm font-semibold text-slate-900">平台内部工具</h2>
          <p className="mt-1 text-xs text-slate-500">
            frontmatter 标记 internal:
            true，仅供平台自身调用，不参与项目交付与评测覆盖。
          </p>
          <div className="mt-2 flex flex-wrap gap-2">{internal.map(card)}</div>
        </section>
      ) : null}

      {selected ? (
        <DetailDrawer
          row={selected}
          stageName={stageName}
          domainName={domainName}
          detail={detail}
          evalState={evalState}
          skills={skillsOfAgent[selected.id] ?? []}
          agentsById={agentsById}
          onClose={close}
          onOpen={(r) => void open(r)}
          onRunEval={() => void runEval()}
        />
      ) : null}
    </div>
  );
}

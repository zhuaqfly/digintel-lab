// 多 Agent 编排：Plan → Execute → Observe → Reflect（模块化单体进程内执行，SSE 推送进度）
import { z } from 'zod';
import { prisma, type Prisma } from '@digintel/db';
import { resolveDomainAgents, resolveHint, resolveProcessAgent, type ActivityDef, type AgentMeta, type ContentCatalog, type ProjectType, type Registry } from '@digintel/core';
import { ApiError, toJson } from '@/lib/api';
import { getEffectiveCatalog } from '@/lib/capabilities';
import { streamChat, type LlmConfig, type TokenUsage } from '@/lib/llm/providers';
import { estimateCost, type Price } from '@/lib/llm/pricing';
import { getProjectType, getRegistry } from '@/lib/registry';
import { getSettings, llmConfigFrom } from '@/lib/settings';

export const RUN_STATUS = {
  planning: 'planning',
  running: 'running',
  paused: 'paused',
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
  interrupted: 'interrupted',
} as const;
export type RunStatus = (typeof RUN_STATUS)[keyof typeof RUN_STATUS];

export interface PlanStep {
  agent_id: string;
  skill_id?: string;
  title: string;
  objective: string;
  depends_on: number[];
}

/** 阶段简报：来自 ProjectStage 快照 */
export interface StageBrief {
  stageKey: string;
  purpose: string;
  activities: ActivityDef[];
  expectedDeliverables: string[];
}

export type Send = (event: string, data: unknown) => void;

const StepSchema = z.object({
  agent_id: z.string().min(1),
  skill_id: z.string().min(1).optional(),
  title: z.string().min(1),
  objective: z.string().min(1),
  depends_on: z.array(z.number().int()).optional(),
});
const PlanSchema = z.object({ steps: z.array(StepSchema).min(1).max(6) });

// ── 计划 ─────────────────────────────────────────────────────────────────────

/** 可参与编排的 Agent：阶段活动的过程 Agent + 项目主 / 次专业域 Agent（去重） */
export function candidateAgents(registry: Registry, catalog: ContentCatalog, type: ProjectType, stage: StageBrief): AgentMeta[] {
  const out = new Map<string, AgentMeta>();
  for (const a of stage.activities) {
    const agent = resolveProcessAgent(catalog, a.process_agent);
    if (agent) out.set(agent.id, agent);
  }
  for (const agent of resolveDomainAgents(registry, catalog, [type.domain_id, ...type.secondary_domain_ids])) out.set(agent.id, agent);
  return [...out.values()];
}

export function buildPlanPrompt(input: { type: ProjectType; stage: StageBrief; goal: string; agents: AgentMeta[]; catalog: ContentCatalog }): ChatMessageLike[] {
  const { type, stage, goal, agents, catalog } = input;
  const master = catalog.agents.get('consulting-workflow');
  const system = [
    '# 角色',
    '你是咨询项目的主控 Agent（项目经理），负责把阶段目标拆解为可顺序执行的多 Agent 协作计划。',
    master?.body ? master.body.slice(0, 3000) : '',
    '',
    '# 拆解规则',
    '- 2–6 个步骤，按执行顺序排列；每一步指定一个 agent_id，可选一个 skill_id。',
    '- agent_id 只能从下方「可用 Agent」中选择；skill_id 只能从该 Agent 的 skills 中选择或省略。',
    '- 每一步的 objective 要说明这一步产出什么、依赖前序哪些成果。',
    '- 只输出 JSON，不要 Markdown 代码块或解释。',
  ]
    .filter(Boolean)
    .join('\n');
  const user = [
    '# 项目',
    `- 类型：${type.name}（${type.id}）；主题域：${type.domain_id}${type.secondary_domain_ids.length ? `；次要域：${type.secondary_domain_ids.join('、')}` : ''}`,
    `- 阶段：${stage.stageKey}；目的：${stage.purpose || '—'}`,
    `- 阶段活动：${stage.activities.map((a) => `${a.name}（${a.process_agent}）`).join('；') || '—'}`,
    `- 期望交付物：${stage.expectedDeliverables.join('、') || '—'}`,
    '',
    '# 编排目标',
    goal,
    '',
    '# 可用 Agent',
    ...agents.map((a) => `- ${a.id}：${a.name}，${a.description}；skills: ${a.availableSkills.filter((s) => catalog.skills.has(s)).join(', ') || '无'}`),
    '',
    '# 输出格式',
    '{"steps":[{"agent_id":"...","skill_id":"...","title":"...","objective":"...","depends_on":[0]}]}',
  ].join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
interface ChatMessageLike {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** 从模型输出中提取首个 JSON 对象（容忍 ```json 代码块与前后说明文字） */
export function extractJson(text: string): unknown {
  const stripped = text.replace(/```(?:json)?/gi, '');
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no json object');
  return JSON.parse(stripped.slice(start, end + 1));
}

/** 解析计划：zod 校验 + Agent / Skill 引用校验；任一不合法返回 null（由调用方回退） */
export function parsePlan(text: string, agents: AgentMeta[], catalog: ContentCatalog): PlanStep[] | null {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch {
    return null;
  }
  const parsed = PlanSchema.safeParse(raw);
  if (!parsed.success) return null;
  const agentIds = new Set(agents.map((a) => a.id));
  const steps: PlanStep[] = [];
  for (const [i, s] of parsed.data.steps.entries()) {
    if (!agentIds.has(s.agent_id)) return null;
    const skillOk = s.skill_id && catalog.skills.has(s.skill_id) && agents.find((a) => a.id === s.agent_id)!.availableSkills.includes(s.skill_id);
    steps.push({
      agent_id: s.agent_id,
      skill_id: skillOk ? s.skill_id : undefined,
      title: s.title.trim(),
      objective: s.objective.trim(),
      depends_on: [...new Set((s.depends_on ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d < i))],
    });
  }
  return steps;
}

/** 回退计划：按阶段活动逐一生成步骤（过程 Agent + 首个可解析的 skill hint），保证编排始终可运行 */
export function fallbackPlan(stage: StageBrief, agents: AgentMeta[], catalog: ContentCatalog, max = 4): PlanStep[] {
  const steps: PlanStep[] = [];
  for (const a of stage.activities.slice(0, max)) {
    const agent = resolveProcessAgent(catalog, a.process_agent) ?? agents[0];
    if (!agent) continue;
    const skillId = a.skill_hints.map((h) => resolveHint(catalog, h)).find((s) => s !== undefined && catalog.skills.has(s));
    steps.push({
      agent_id: agent.id,
      skill_id: skillId,
      title: a.name,
      objective: `${a.name}：服务于阶段目标「${stage.purpose || stage.stageKey}」，产出可直接用于后续步骤的分析成果。`,
      depends_on: steps.length ? [steps.length - 1] : [],
    });
  }
  if (!steps.length && agents[0]) {
    const skill = agents[0].availableSkills.find((s) => catalog.skills.has(s));
    steps.push({ agent_id: agents[0].id, skill_id: skill, title: '阶段分析', objective: stage.purpose || stage.stageKey, depends_on: [] });
  }
  return steps;
}

// ── 观察 / 反思 ──────────────────────────────────────────────────────────────

export const MIN_OUTPUT_CHARS = 300;
const PLACEHOLDER_RE = /TODO|待补充|XXX|TBD/i;
const CONCLUSION_RE = /^#{1,4}\s*.*结论/m;
const SUGGESTION_RE = /^#{1,4}\s*.*建议/m;

export interface ObserveResult {
  ok: boolean;
  issues: string[];
}

/** 确定性质量观察：非空、篇幅、无占位、含「结论 / 建议」类标题与 Markdown 结构 */
export function observe(output: string | null | undefined, minChars = MIN_OUTPUT_CHARS): ObserveResult {
  const text = (output ?? '').trim();
  const issues: string[] = [];
  if (!text) issues.push('输出为空');
  else {
    if (text.length < minChars) issues.push(`内容过短（${text.length} 字，需 ≥ ${minChars} 字）`);
    if (PLACEHOLDER_RE.test(text)) issues.push('包含 TODO / 待补充 / XXX 占位内容');
    if (!/^#{1,4}\s/m.test(text)) issues.push('缺少 Markdown 结构化标题');
    if (!CONCLUSION_RE.test(text)) issues.push('缺少「结论」章节标题');
    if (!SUGGESTION_RE.test(text)) issues.push('缺少「建议」章节标题');
  }
  return { ok: issues.length === 0, issues };
}

/** Reflect 决策：观察不通过且未达最大尝试次数（/admin/settings → orchestration.maxStepAttempts）→ 重试并附带修正意见 */
export function shouldRetry(attempts: number, observed: ObserveResult, maxAttempts: number): boolean {
  return !observed.ok && attempts < maxAttempts;
}

// ── 状态流转 ─────────────────────────────────────────────────────────────────

export type RunAction = 'pause' | 'resume' | 'cancel';

export function nextRunStatus(status: string, action: RunAction): RunStatus {
  const S = RUN_STATUS;
  const ok =
    (action === 'pause' && status === S.running) ||
    (action === 'resume' && (status === S.paused || status === S.interrupted)) ||
    (action === 'cancel' && ([S.planning, S.running, S.paused, S.interrupted] as RunStatus[]).includes(status as RunStatus));
  if (!ok) throw new ApiError(409, 'INVALID_RUN_STATE', `运行状态 ${status} 不允许操作 ${action}`);
  if (action === 'pause') return S.paused;
  if (action === 'resume') return S.running;
  return S.cancelled;
}

export function serializeStep(s: { id: string; position: number; agentId: string; skillId: string | null; title: string; objective: string; dependsOn: number[]; status: string; output: string | null; reflection: unknown; attempts: number; startedAt: Date | null; finishedAt: Date | null }) {
  return {
    id: s.id,
    position: s.position,
    agentId: s.agentId,
    skillId: s.skillId,
    title: s.title,
    objective: s.objective,
    dependsOn: s.dependsOn,
    status: s.status,
    output: s.output,
    reflection: s.reflection,
    attempts: s.attempts,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
  };
}

export function serializeRun(run: { id: string; projectId: string; createdById: string; stageKey: string | null; goal: string; status: string; currentStep: number; error: string | null; startedAt: Date | null; finishedAt: Date | null; createdAt: Date }, steps: ReturnType<typeof serializeStep>[] = []) {
  return {
    id: run.id,
    projectId: run.projectId,
    createdById: run.createdById,
    stageKey: run.stageKey,
    goal: run.goal,
    status: run.status,
    currentStep: run.currentStep,
    error: run.error,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    createdAt: run.createdAt,
    steps,
    summary: { total: steps.length, done: steps.filter((s) => s.status === 'done').length, failed: steps.filter((s) => s.status === 'failed').length },
  };
}

/** 进程内中断控制器：cancel 立即中断正在进行的模型调用 */
const controllers = new Map<string, AbortController>();
export function abortRun(runId: string): void {
  controllers.get(runId)?.abort();
}

let interruptedSweepDone = false;
/** 每个进程只执行一次：把非本进程持有的 running 运行标记为 interrupted（进程重启后可恢复） */
export async function markInterruptedRuns(): Promise<void> {
  if (interruptedSweepDone) return;
  interruptedSweepDone = true;
  await prisma.orchestrationRun.updateMany({ where: { status: RUN_STATUS.running, id: { notIn: [...controllers.keys()] } }, data: { status: RUN_STATUS.interrupted } });
}

// ── 执行 ─────────────────────────────────────────────────────────────────────

type RunRow = Prisma.OrchestrationRunGetPayload<{ include: { steps: true; project: true } }>;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function buildStepSystem(input: { run: RunRow; type: ProjectType; stage: StageBrief; agent: AgentMeta; skillBody: string; previous: { position: number; title: string; output: string }[]; issues: string[] }): string {
  const { run, type, stage, agent, skillBody, previous, issues } = input;
  return [
    '# 角色',
    `你是「${agent.name}」（${agent.id}）。${agent.description}`,
    clip(agent.body, 4000),
    skillBody ? `\n# 执行方法（Skill）\n${clip(skillBody, 4000)}` : '',
    '',
    '# 项目上下文',
    `- 项目：${run.project.name}；类型：${type.name}；阶段：${stage.stageKey}（${stage.purpose || '—'}）`,
    `- 阶段期望交付物：${stage.expectedDeliverables.join('、') || '—'}`,
    `- 编排目标：${run.goal}`,
    previous.length ? `- 前序步骤成果（摘要）：\n${previous.map((p) => `  [${p.position}] ${p.title}：${clip(p.output, 1500)}`).join('\n')}` : '',
    issues.length ? `\n# 修正要求（上一版未通过检查，请逐条修正）\n${issues.map((i) => `- ${i}`).join('\n')}` : '',
    '',
    '# 输出要求',
    `- Markdown；正文 ≥ ${MIN_OUTPUT_CHARS} 字；必须包含「## 结论」与「## 建议」章节；可按需增加「分析」「发现」等章节。`,
    '- 只输出本步骤成果本身，不要复述任务，不要出现 TODO / 待补充 / XXX 等占位内容。',
  ]
    .filter((l) => l !== '')
    .join('\n');
}

/** 阶段简报：activities / expectedDeliverables 来自 ProjectStage 快照，purpose 取自注册表阶段定义 */
async function loadStageBrief(registry: Registry, project: { id: string; currentStageKey: string | null }, stageKey: string | null): Promise<StageBrief> {
  const key = stageKey ?? project.currentStageKey;
  if (!key) return { stageKey: '—', purpose: '', activities: [], expectedDeliverables: [] };
  const stage = await prisma.projectStage.findFirst({ where: { projectId: project.id, stageKey: key } });
  if (!stage) throw new ApiError(404, 'STAGE_NOT_FOUND', `阶段 ${key} 不存在`);
  return {
    stageKey: stage.stageKey,
    purpose: registry.stageDefinitions.get(key)?.purpose ?? '',
    activities: (stage.activities ?? []) as unknown as ActivityDef[],
    expectedDeliverables: stage.expectedDeliverables,
  };
}

async function recordUsage(input: { projectId: string; userId: string; config: LlmConfig; usage: TokenUsage; latencyMs: number; prices: Record<string, Price> }): Promise<void> {
  await prisma.usageRecord.create({
    data: {
      projectId: input.projectId,
      userId: input.userId,
      purpose: 'orchestration',
      provider: input.config.provider,
      model: input.config.model,
      promptTokens: input.usage.promptTokens,
      completionTokens: input.usage.completionTokens,
      cost: estimateCost(input.config.model, input.usage, input.prices),
      latencyMs: input.latencyMs,
    },
  });
}

/** 执行编排： Planning（若尚无步骤）→ 逐步 Execute / Observe / Reflect → 汇总状态。暂停在步骤边界生效，取消通过 abortRun 立即中断。 */
export async function runOrchestration(runId: string, send: Send = () => undefined): Promise<void> {
  const controller = new AbortController();
  controllers.set(runId, controller);
  try {
    const run = await prisma.orchestrationRun.findUnique({ where: { id: runId }, include: { steps: { orderBy: { position: 'asc' } }, project: true } });
    if (!run) throw new ApiError(404, 'RUN_NOT_FOUND', '编排运行不存在');
    if (([RUN_STATUS.completed, RUN_STATUS.cancelled] as RunStatus[]).includes(run.status as RunStatus)) throw new ApiError(409, 'INVALID_RUN_STATE', `运行已${run.status === RUN_STATUS.completed ? '完成' : '取消'}`);

    const settings = await getSettings();
    const config = llmConfigFrom(settings);
    const { prices } = settings.llm;
    const { registry } = await getRegistry();
    // 有效目录：目录 + 能力市场已发布快照（含本项目命中的灰度）
    const catalog = await getEffectiveCatalog(run.projectId);
    const type = getProjectType(registry, run.project.typeId);
    const stage = await loadStageBrief(registry, run.project, run.stageKey);

    // Plan
    let steps = run.steps;
    if (!steps.length) {
      const agents = candidateAgents(registry, catalog, type, stage);
      let plan: PlanStep[] | null = null;
      if (config.provider !== 'mock') {
        try {
          const started = Date.now();
          const { text, usage } = await streamChat(config, buildPlanPrompt({ type, stage, goal: run.goal, agents, catalog }), controller.signal);
          await recordUsage({ projectId: run.projectId, userId: run.createdById, config, usage, latencyMs: Date.now() - started, prices });
          plan = parsePlan(text, agents, catalog);
        } catch (err) {
          if (controller.signal.aborted) throw err;
          plan = null;
        }
      }
      const source = plan ? 'llm' : 'fallback';
      plan ??= fallbackPlan(stage, agents, catalog);
      await prisma.$transaction([
        prisma.orchestrationStep.createMany({
          data: plan.map((p, position) => ({ runId, position, agentId: p.agent_id, skillId: p.skill_id, title: p.title, objective: p.objective, dependsOn: p.depends_on })),
        }),
        prisma.orchestrationRun.update({ where: { id: runId }, data: { status: RUN_STATUS.running, startedAt: run.startedAt ?? new Date() } }),
      ]);
      steps = await prisma.orchestrationStep.findMany({ where: { runId }, orderBy: { position: 'asc' } });
      send('plan', { runId, source, steps: steps.map(serializeStep) });
    } else {
      await prisma.orchestrationRun.update({ where: { id: runId }, data: { status: RUN_STATUS.running } });
    }

    // Execute / Observe / Reflect
    for (const step of steps) {
      if (step.status === 'done') continue;
      const fresh = await prisma.orchestrationRun.findUnique({ where: { id: runId }, select: { status: true } });
      if (fresh?.status === RUN_STATUS.paused) {
        send('done', { status: RUN_STATUS.paused, runId });
        return;
      }
      if (fresh?.status === RUN_STATUS.cancelled) {
        send('done', { status: RUN_STATUS.cancelled, runId });
        return;
      }
      await executeStep({ run, step, config, prices, maxAttempts: settings.orchestration.maxStepAttempts, catalog, type, stage, signal: controller.signal, send });
      await prisma.orchestrationRun.update({ where: { id: runId }, data: { currentStep: step.position + 1 } });
    }
    const final = await prisma.orchestrationRun.update({ where: { id: runId }, data: { status: RUN_STATUS.completed, finishedAt: new Date() } });
    const allSteps = await prisma.orchestrationStep.findMany({ where: { runId }, orderBy: { position: 'asc' } });
    send('done', serializeRun(final, allSteps.map(serializeStep)));
  } catch (err) {
    if (controller.signal.aborted) {
      const current = await prisma.orchestrationRun.findUnique({ where: { id: runId }, select: { status: true } });
      if (current && current.status !== RUN_STATUS.cancelled) {
        await prisma.orchestrationRun.update({ where: { id: runId }, data: { status: RUN_STATUS.cancelled, finishedAt: new Date() } });
      }
      send('done', { status: RUN_STATUS.cancelled, runId });
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    await prisma.orchestrationRun.update({ where: { id: runId }, data: { status: RUN_STATUS.failed, error: message, finishedAt: new Date() } });
    send('error', { message });
  } finally {
    controllers.delete(runId);
  }
}

async function executeStep(input: { run: RunRow; step: RunRow['steps'][number]; config: LlmConfig; prices: Record<string, Price>; maxAttempts: number; catalog: ContentCatalog; type: ProjectType; stage: StageBrief; signal: AbortSignal; send: Send }): Promise<{ status: 'done' | 'failed' }> {
  const { run, step, config, prices, maxAttempts, catalog, type, stage, signal, send } = input;
  const agent = catalog.agents.get(step.agentId) ?? [...catalog.agents.values()][0];
  const skill = step.skillId ? catalog.skills.get(step.skillId) : undefined;
  const previous = (
    await prisma.orchestrationStep.findMany({
      where: { runId: run.id, position: { lt: step.position }, output: { not: null }, status: 'done' },
      orderBy: { position: 'asc' },
    })
  ).map((s) => ({ position: s.position, title: s.title, output: s.output ?? '' }));
  const user = `# 任务\n${step.title}\n\n${step.objective}\n\n请直接输出本步骤的成果（Markdown，含「## 结论」与「## 建议」），控制在 600 字以内，不要重复任务描述。`;
  let attempts = step.attempts;
  let issues: string[] = [];
  for (;;) {
    attempts++;
    await prisma.orchestrationStep.update({ where: { id: step.id }, data: { status: 'running', attempts, startedAt: step.startedAt ?? new Date() } });
    send('step_start', { position: step.position, stepId: step.id, title: step.title, agentId: step.agentId, skillId: step.skillId, attempt: attempts });
    const system = buildStepSystem({ run, type, stage, agent, skillBody: skill?.body ?? '', previous, issues });
    const started = Date.now();
    const { text, usage } = await streamChat(config, [{ role: 'system', content: system }, { role: 'user', content: user }], signal, { onToken: (t) => send('step_token', { position: step.position, text: t }) });
    await recordUsage({ projectId: run.projectId, userId: run.createdById, config, usage, latencyMs: Date.now() - started, prices });
    const observed = observe(text);
    send('step_observe', { position: step.position, ok: observed.ok, issues: observed.issues, attempt: attempts });
    if (observed.ok || !shouldRetry(attempts, observed, maxAttempts)) {
      const status = observed.ok ? 'done' : 'failed';
      const reflection = { ...observed, attempts, takeover: false, degraded: status === 'failed' ? '待补充' : undefined };
      await prisma.orchestrationStep.update({ where: { id: step.id }, data: { status, output: text, reflection: toJson(reflection), finishedAt: new Date() } });
      send(status === 'done' ? 'step_done' : 'step_failed', { position: step.position, status, issues: observed.issues, attempts });
      return { status };
    }
    // Reflect：记录问题，带着修正意见重试
    issues = observed.issues;
    await prisma.orchestrationStep.update({ where: { id: step.id }, data: { output: text, reflection: toJson({ ...observed, attempts, retry: true }) } });
    send('step_retry', { position: step.position, attempt: attempts + 1, issues: observed.issues });
  }
}

/** 汇总步骤输出为 Markdown（失败步骤标注待补充） */
/** 把步骤产出中的标题统一降级，使其嵌套在步骤标题之下，避免产出自带的 H1/H2 把章节结构打平 */
export function demoteHeadings(markdown: string, by = 2): string {
  return markdown.replace(/^(#{1,6})(\s)/gm, (_m, hashes: string, space: string) => `${'#'.repeat(Math.min(6, hashes.length + by))}${space}`);
}

export function runToMarkdown(run: { goal: string; stageKey: string | null }, steps: { position: number; title: string; status: string; output: string | null }[]): string {
  const lines = [`# ${run.goal}`, '', `> 阶段：${run.stageKey ?? '—'}；来源：多 Agent 编排`, ''];
  for (const s of steps) {
    lines.push(`## ${s.position + 1}. ${s.title}`, '', s.status === 'done' && s.output ? demoteHeadings(s.output) : '> 待补充：该步骤未能产出可用成果，请顾问人工补充。', '');
  }
  lines.push('## 结论', '', '请顾问根据以上各步骤成果归纳结论。', '', '## 建议', '', '请顾问根据以上各步骤成果提出建议。');
  return lines.join('\n');
}

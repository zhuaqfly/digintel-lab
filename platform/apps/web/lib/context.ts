// 分层上下文组装：全局规范 → 类型 / 阶段 → 当前活动（Agent + Skill）→ 专业域 Agent → 项目 → 对话约定
import {
  resolveDomainAgents,
  resolveHint,
  resolveProcessAgent,
  type ActivityDef,
  type ContentCatalog,
  type ProjectType,
  type Registry,
} from '@digintel/core';
import type { Project } from '@digintel/db';

export interface ContextInput {
  registry: Registry;
  catalog: ContentCatalog;
  type: ProjectType;
  project: Project;
  stage: {
    stageKey: string;
    purpose: string;
    activities: ActivityDef[];
    gates: { rule: string; severity: string }[];
    expectedDeliverables: string[];
  };
  activityKey?: string | null;
  maxContextChars: number;
  /** 检索到的相关知识（注入「# 相关知识」段，引用时标注 [K1]…） */
  knowledge?: KnowledgeContextItem[];
  /** 项目关联企业的转型图摘要（lib/ontology.buildEnterpriseContext），未关联时为空 */
  enterpriseContext?: string | null;
}

/** 注入对话上下文的知识条目（检索结果） */
export interface KnowledgeContextItem {
  id: string;
  title: string;
  source: string;
  snippet: string;
}

export interface ContextSummary {
  system: string;
  /** 实际注入的 Skill / Agent id，供 meta 事件展示 */
  skills: string[];
  agents: string[];
  /** 实际注入的知识条目（按注入顺序编号 [K1]…） */
  knowledge: KnowledgeContextItem[];
}

const GLOBAL_RULES = `# 角色与工作规范
你是一名资深的数智化咨询专家，正在咨询项目工作台中与咨询顾问协作。
- 始终使用简体中文，输出使用 Markdown（标题、列表、表格）。
- 结论要有依据：引用项目资料、访谈事实或方法论；信息不足时明确列出待确认问题，不要臆造。
- 严格围绕当前阶段的目标与门禁推进，回答需服务于本阶段的预期交付物。
- 当用户提供事实（访谈记录、数据）时，先提炼要点再给判断，并标注置信程度。`;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n…（内容已截断）` : text;
}

function profileLines(project: Project): string[] {
  const p = project.clientProfile as Record<string, unknown>;
  const entries = Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (!entries.length) return [];
  return entries.map(([k, v]) => `- ${k}：${typeof v === 'string' ? v : JSON.stringify(v)}`);
}

export function buildSystemPrompt(input: ContextInput): ContextSummary {
  const { registry, catalog, type, project, stage } = input;
  const skills: string[] = [];
  const agents: string[] = [];
  const parts: string[] = [GLOBAL_RULES];

  // 2. 类型 / 阶段
  const domainNames = [type.domain_id, ...type.secondary_domain_ids].map((d) => registry.domains.get(d)?.name ?? d);
  parts.push(
    [
      `# 项目类型与当前阶段`,
      `- 项目类型：${type.name}（${type.id}，${type.engagement_model}）`,
      `- 涉及专业域：${domainNames.join('、')}`,
      `- 当前阶段：${registry.stageDefinitions.get(stage.stageKey)?.name ?? stage.stageKey}（${stage.stageKey}）`,
      `- 阶段目的：${stage.purpose}`,
      `- 本阶段活动：${stage.activities.map((a) => `${a.name}（${a.key}）`).join('、')}`,
      `- 阶段门禁：${stage.gates.map((g) => `${g.rule}[${g.severity}]`).join('；')}`,
      `- 预期交付物：${stage.expectedDeliverables.join('、') || '（未定义）'}`,
    ].join('\n'),
  );

  // 3. 当前活动：过程 Agent + Skill 正文
  const activity = input.activityKey ? stage.activities.find((a) => a.key === input.activityKey) : undefined;
  if (activity) {
    const agent = resolveProcessAgent(catalog, activity.process_agent);
    const budget = Math.max(2000, Math.floor(input.maxContextChars * 0.5));
    const skillIds = activity.skill_hints.map((h) => resolveHint(catalog, h)).filter((s): s is string => !!s);
    const blocks: string[] = [`# 当前活动：${activity.name}`, `- 过程 Agent：${activity.process_agent}${agent ? `（${agent.name}）` : ''}`];
    if (agent) {
      agents.push(agent.id);
      blocks.push(`## Agent 指引：${agent.name}`, clip(agent.body, Math.floor(budget * 0.4)));
    }
    const perSkill = skillIds.length ? Math.floor((budget * 0.6) / skillIds.length) : 0;
    skillIds.forEach((id) => {
      const skill = catalog.skills.get(id);
      if (!skill) return;
      skills.push(id);
      blocks.push(`## 方法论：${skill.name}（${id}）`, clip(skill.body, perSkill));
    });
    if (!skillIds.length) blocks.push('- 本活动未绑定方法论技能，按通用咨询方法推进');
    parts.push(blocks.join('\n\n'));
  }

  // 4. 专业域 Agent（类型主域 + 次域）；注入知识时相应下调，为知识段留出预算
  const knowledge = (input.knowledge ?? []).filter((k) => k.snippet);
  const domainAgents = resolveDomainAgents(registry, catalog, [type.domain_id, ...type.secondary_domain_ids]);
  if (domainAgents.length) {
    const perAgent = Math.max(600, Math.floor(input.maxContextChars * (knowledge.length ? 0.12 : 0.15) / domainAgents.length));
    parts.push(
      [
        '# 专业域专家视角',
        ...domainAgents.map((a) => {
          agents.push(a.id);
          return `## ${a.name}（${a.id}）\n${clip(a.body || a.description, perAgent)}`;
        }),
      ].join('\n\n'),
    );
  }

  // 5. 相关知识（RAG）：引用时标注 [K1]…；预算约 12%
  if (knowledge.length) {
    const budget = Math.floor(input.maxContextChars * 0.12);
    const per = Math.max(400, Math.floor(budget / knowledge.length));
    parts.push(
      [
        '# 相关知识（来自方法论与案例库，引用时请标注对应编号）',
        ...knowledge.map((k, i) => `[K${i + 1}] ${k.title}（${k.source}）\n${clip(k.snippet, per)}`),
      ].join('\n\n'),
    );
  }

  // 6. 项目画像与阶段交接结论
  const profile = profileLines(project);
  const handoffs = Object.entries((project.handoffs ?? {}) as Record<string, string>).filter(([, v]) => v);
  if (profile.length || handoffs.length) {
    const lines = ['# 项目背景'];
    if (profile.length) lines.push('## 客户画像', ...profile);
    if (handoffs.length) {
      lines.push(
        '## 前序阶段交接结论',
        ...handoffs.map(([k, v]) => `- ${registry.stageDefinitions.get(k)?.name ?? k}：${clip(v.replace(/\s+/g, ' '), 600)}`),
      );
    }
    parts.push(lines.join('\n'));
  }

  // 6b. 企业转型图（本体）：评估优先级、能力缺口、主成熟度模型（数智化成熟度模型）、举措 ROI 与复盘结论
  if (input.enterpriseContext) {
    parts.push(input.enterpriseContext);
    // 评估结论要落到成效上，提取环节才能把项目评估连到企业成效（影响面）
    parts.push('# 评估结论约定\n- 给出维度评估结论时，用一行注明该差距主要影响哪些成效，成效名称沿用上面企业上下文中列出的原名；对话中没有依据时向用户确认，不要臆造。');
  }

  parts.push(
    '# 输出约定\n- 先给结论，再给依据与下一步行动；需要客户确认的事项单独列出。\n- 回复控制在 400 字以内（用户明确要求展开时除外）：用短段落和要点，不重复项目背景、阶段说明和已有对话内容，不展开与当前问题无关的分析框架。\n- 若用户的请求超出当前阶段范围，说明原因并建议调整阶段或活动。',
  );
  return { system: parts.join('\n\n'), skills, agents, knowledge };
}

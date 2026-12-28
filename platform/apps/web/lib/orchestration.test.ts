import { describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadContent } from '@digintel/core';

// 纯函数测试：编排模块引入数据库单例，这里用空实现替身（数据库部分由冒烟覆盖）
vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));

import { getProjectType } from '@/lib/registry';
import { candidateAgents, demoteHeadings, extractJson, fallbackPlan, nextRunStatus, observe, parsePlan, runToMarkdown, shouldRetry, RUN_STATUS, type StageBrief } from './orchestration';

const CAPABILITIES_DIR = fileURLToPath(new URL('../../../capabilities', import.meta.url));

async function fixture() {
  const { registry, catalog } = await loadContent(CAPABILITIES_DIR);
  return { registry, catalog, type: getProjectType(registry, 'data-governance-planning') };
}

const stage: StageBrief = {
  stageKey: 'investigate',
  purpose: '摸清数据管理现状与差距',
  activities: [
    { key: 'interview', name: '访谈调研', process_agent: 'research-analyst', skill_hints: ['interview-guide'] },
    { key: 'assess', name: '成熟度评估', process_agent: 'assessment-analyst', skill_hints: ['maturity-assessment'] },
  ],
  expectedDeliverables: ['现状评估报告'],
};

const goodOutput = () => `## 分析\n${'现状描述。'.repeat(80)}\n## 结论\n结论内容。\n## 建议\n建议内容。`;

describe('extractJson / parsePlan', () => {
  it('提取代码块中的 JSON 并通过引用校验', async () => {
    const { registry, catalog, type } = await fixture();
    const agents = candidateAgents(registry, catalog, type, stage);
    const text = `\`\`\`json\n${JSON.stringify({ steps: [
      { agent_id: agents[0].id, skill_id: agents[0].availableSkills[0], title: '访谈', objective: '产出纪要', depends_on: [] },
      { agent_id: agents[0].id, title: '评估', objective: '产出评分', depends_on: [0, 99] },
    ] })}\n\`\`\``;
    const plan = parsePlan(text, agents, catalog);
    expect(plan).not.toBeNull();
    expect(plan![1].depends_on).toEqual([0]);
    expect(plan![0].skill_id).toBe(agents[0].availableSkills[0]);
  });

  it('非法 JSON 或未知 agent 返回 null（由调用方回退）', async () => {
    const { registry, catalog, type } = await fixture();
    const agents = candidateAgents(registry, catalog, type, stage);
    expect(parsePlan('not json', agents, catalog)).toBeNull();
    expect(parsePlan(JSON.stringify({ steps: [{ agent_id: 'nope', title: 'x', objective: 'y' }] }), agents, catalog)).toBeNull();
    expect(() => extractJson('')).toThrow();
  });

  it('回退计划按阶段活动生成且引用合法', async () => {
    const { registry, catalog, type } = await fixture();
    const agents = candidateAgents(registry, catalog, type, stage);
    const plan = fallbackPlan(stage, agents, catalog);
    expect(plan).toHaveLength(2);
    expect(plan[1].depends_on).toEqual([0]);
    for (const p of plan) {
      expect(catalog.agents.has(p.agent_id)).toBe(true);
      if (p.skill_id) expect(catalog.skills.has(p.skill_id)).toBe(true);
    }
  });
});

describe('observe / shouldRetry', () => {
  it('通过：篇幅足够、结构完整、无占位', () => {
    expect(observe(goodOutput()).ok).toBe(true);
  });

  it('拦截：空输出与过短输出', () => {
    expect(observe('').issues).toContain('输出为空');
    expect(observe('## 结论\n短').ok).toBe(false);
  });

  it('拦截：占位内容与缺少结论章节', () => {
    const placeholder = `## 分析\n${'现状描述。'.repeat(80)}\n## 结论\nTODO\n## 建议\n待补充`;
    expect(observe(placeholder).issues.some((i) => i.includes('占位'))).toBe(true);
    const noConclusion = `## 分析\n${'现状描述。'.repeat(80)}`;
    expect(observe(noConclusion).issues.some((i) => i.includes('结论'))).toBe(true);
  });

  it('重试决策：未达上限重试，达到上限停止', () => {
    const bad = { ok: false, issues: ['x'] };
    expect(shouldRetry(1, bad, 2)).toBe(true);
    expect(shouldRetry(2, bad, 2)).toBe(false);
    expect(shouldRetry(1, { ok: true, issues: [] }, 2)).toBe(false);
  });
});

describe('nextRunStatus', () => {
  it('pause / resume / cancel 的合法流转', () => {
    expect(nextRunStatus(RUN_STATUS.running, 'pause')).toBe(RUN_STATUS.paused);
    expect(nextRunStatus(RUN_STATUS.paused, 'resume')).toBe(RUN_STATUS.running);
    expect(nextRunStatus(RUN_STATUS.interrupted, 'resume')).toBe(RUN_STATUS.running);
    expect(nextRunStatus(RUN_STATUS.paused, 'cancel')).toBe(RUN_STATUS.cancelled);
  });

  it('非法流转抛 409', () => {
    expect(() => nextRunStatus(RUN_STATUS.completed, 'pause')).toThrow(/不允许/);
    expect(() => nextRunStatus(RUN_STATUS.completed, 'resume')).toThrow();
    expect(() => nextRunStatus(RUN_STATUS.cancelled, 'cancel')).toThrow();
  });
});

describe('runToMarkdown', () => {
  it('汇总步骤输出，失败步骤标注待补充', () => {
    const md = runToMarkdown({ goal: '评估现状', stageKey: 'investigate' }, [
      { position: 0, title: '访谈', status: 'done', output: '# 访谈纪要\n## 结论\n好' },
      { position: 1, title: '评估', status: 'failed', output: null },
    ]);
    expect(md).toContain('# 评估现状');
    expect(md).toContain('## 1. 访谈');
    // 步骤产出自带的标题降两级，嵌套在步骤标题之下
    expect(md).toContain('### 访谈纪要\n#### 结论\n好');
    expect(md).not.toContain('\n# 访谈纪要');
    expect(md).toContain('待补充');
  });

  it('demoteHeadings 最多降到六级', () => {
    expect(demoteHeadings('##### 五级\n###### 六级\n正文', 2)).toBe('###### 五级\n###### 六级\n正文');
  });
});

// 分层上下文组装：注入类型 / 阶段信息、活动的 Agent + Skill 正文、专业域 Agent、项目画像
import { beforeAll, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import type { Project } from '@digintel/db';

process.env.DIGINTEL_CAPABILITIES_DIR = fileURLToPath(new URL('../../../capabilities/', import.meta.url));

import { buildSystemPrompt } from '@/lib/context';
import { getProjectType, getRegistry } from '@/lib/registry';
import { buildStageSnapshots } from '@/lib/stages';

describe('buildSystemPrompt', () => {
  let ctx: Parameters<typeof buildSystemPrompt>[0];
  let investigateActivities: ReturnType<typeof buildStageSnapshots>[number]['activities'];

  beforeAll(async () => {
    const { registry, catalog } = await getRegistry();
    const type = getProjectType(registry, 'transformation-top-level-planning');
    const stage = buildStageSnapshots(registry, type).find((s) => s.stageKey === 'investigate')!;
    investigateActivities = stage.activities;
    const project = {
      id: 'p1',
      name: '某集团数智化转型顶层规划',
      clientProfile: { client: '某集团', industry: '制造业' },
      handoffs: { mobilize: '已识别 12 位关键干系人' },
    } as unknown as Project;
    ctx = {
      registry,
      catalog,
      type,
      project,
      stage: { stageKey: stage.stageKey, purpose: '摸清现状与差距', activities: stage.activities, gates: stage.gates, expectedDeliverables: stage.expectedDeliverables },
      maxContextChars: 20000,
    };
  });

  it('包含全局规范、类型 / 阶段信息、项目画像与交接结论', () => {
    const r = buildSystemPrompt(ctx);
    expect(r.system).toContain('数智化咨询专家');
    expect(r.system).toContain('数智化转型顶层规划');
    expect(r.system).toContain('investigate');
    expect(r.system).toContain('摸清现状与差距');
    expect(r.system).toContain('成熟度评估报告');
    expect(r.system).toContain('客户画像');
    expect(r.system).toContain('某集团');
    expect(r.system).toContain('已识别 12 位关键干系人');
    expect(r.system).toContain('# 输出约定');
    expect(r.agents.length).toBeGreaterThan(0);
  });

  it('指定活动时注入执行 Agent 与 skill_hints 对应的 Skill', () => {
    const activity = investigateActivities.find((a) => a.key === 'maturity-assessment')!;
    const r = buildSystemPrompt({ ...ctx, activityKey: activity.key });
    expect(r.system).toContain(`# 当前活动：${activity.name}`);
    // 专业活动直接由专业域 Agent 执行：成熟度评估 → diagnosis-agent（其 available_skills 声明了 maturity-assessment）
    expect(r.system).toContain('diagnosis-agent（诊断评估专家）');
    expect(r.skills).toContain('maturity-assessment');
    expect(r.system).toContain('方法论：');
    expect(r.agents).toContain('diagnosis-agent');
  });

  it('未绑定 Skill 的活动给出通用提示', () => {
    const validate = buildStageSnapshots(ctx.registry, ctx.type).find((s) => s.stageKey === 'validate')!;
    expect(validate.activities.find((a) => a.key === 'review-workshop')!.skill_hints).toEqual([]);
    const r = buildSystemPrompt({ ...ctx, stage: { ...ctx.stage, stageKey: 'validate', activities: validate.activities }, activityKey: 'review-workshop' });
    expect(r.system).toContain('本活动未绑定方法论技能');
    expect(r.skills).toEqual([]);
  });

  it('超出上下文预算时截断', () => {
    const activity = investigateActivities.find((a) => a.key === 'maturity-assessment')!;
    const r = buildSystemPrompt({ ...ctx, activityKey: activity.key, maxContextChars: 2000 });
    expect(r.system).toContain('（内容已截断）');
  });

  it('关联企业时在项目背景之后、输出约定之前注入企业转型图；未关联不注入', () => {
    const r = buildSystemPrompt({ ...ctx, enterpriseContext: '# 企业转型图\n## 问题优先级\n- P18 …' });
    expect(r.system.indexOf('# 企业转型图')).toBeGreaterThan(r.system.indexOf('# 项目背景'));
    expect(r.system.indexOf('# 企业转型图')).toBeLessThan(r.system.indexOf('# 输出约定'));
    expect(buildSystemPrompt({ ...ctx, enterpriseContext: null }).system).not.toContain('# 企业转型图');
  });
});

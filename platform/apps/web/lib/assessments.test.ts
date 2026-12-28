// 评估结论：等级映射、模型 JSON 解析容错、对话渲染、mock 提取、DCMM 维度提示词
import type { MaturityModel } from '@digintel/core';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { EXTRACT_SYSTEM_PROMPT, extractAssessments, extractPromptFor, levelOf, linkOutcomes, linkOutcomesPrompt, matchDimensionName, normalizeExtracted, parseExtractJson, renderTranscript } from '@/lib/assessments';

// 数据库模块在导入时即创建连接池，这里只需纯函数与 mock 提取，故整体替身
vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));

const DCMM: MaturityModel = {
  key: 'dcmm',
  name: 'DCMM 数据管理能力成熟度',
  levels: [
    { level: 1, name: '初始级', description: '' },
    { level: 2, name: '受管理级', description: '' },
    { level: 3, name: '稳健级', description: '' },
    { level: 4, name: '量化管理级', description: '' },
    { level: 5, name: '优化级', description: '' },
  ],
  dimensions: [
    { key: 'data-strategy', name: '数据战略' },
    { key: 'data-governance', name: '数据治理' },
  ],
};

describe('levelOf', () => {
  it('分数向下取整映射到 L1–L5 等级标签（与成熟度页签一致）', () => {
    expect(levelOf(1)).toBe('L1 起步级');
    expect(levelOf(1.5)).toBe('L1 起步级');
    expect(levelOf(2.5)).toBe('L2 连接级');
    expect(levelOf(3.4)).toBe('L3 数据驱动级');
    expect(levelOf(4.6)).toBe('L4 智能协同级');
    expect(levelOf(9)).toBe('L5 生态智能级');
    expect(levelOf(-1)).toBe('L1 起步级');
  });

  it('传入成熟度模型的等级名称时按该模型映射', () => {
    expect(levelOf(2, DCMM.levels.map((l) => l.name))).toBe('L2 受管理级');
  });
});

describe('extractPromptFor', () => {
  it('未关联企业时为通用提示词；关联后按模型能力域与等级名称生成', () => {
    expect(extractPromptFor()).toBe(EXTRACT_SYSTEM_PROMPT);
    const p = extractPromptFor(DCMM);
    expect(p).toContain('数据战略、数据治理');
    expect(p).toContain('1=L1 初始级');
    expect(p).toContain('5=L5 优化级');
    expect(p).toContain('L2 受管理级');
    expect(normalizeExtracted({ assessments: [{ dimension: '数据安全', score: 2 }] }, undefined, DCMM.levels.map((l) => l.name)).rows[0].level).toBe('L2 受管理级');
  });

  it('成效关联提示词：只允许从企业成效清单中选用；关联结果按清单名归一并限制每维 3 个', async () => {
    const prompt = linkOutcomesPrompt([{ dimension: '数据安全', note: '标准缺失' }], ['运营降本', '数据安全合规']);
    expect(prompt).toContain('{"<维度名>": ["<成效名>", ...]}');
    expect(prompt).toContain('- 运营降本\n- 数据安全合规');
    // mock provider：第 1 条结论关联到清单首个成效，第 2 条为空
    const linked = await linkOutcomes([{ id: 'm1', role: 'user', content: '数据安全影响合规' }], [{ dimension: '数据安全' }, { dimension: '数据架构' }], ['运营降本', '数据安全合规'], new AbortController().signal);
    expect(linked).toEqual({ 数据安全: ['运营降本'] });
    expect(await linkOutcomes([{ id: 'm1', role: 'user', content: '……' }], [], ['运营降本'], new AbortController().signal)).toEqual({});
  });
});

describe('matchDimensionName', () => {
  const dims = ['数智战略与治理', '组织与数智人才', '业务流程与场景', '数据要素与治理', '技术平台与架构', 'AI 与智能应用', '价值实现与生态'];
  it('精确 / 包含 / 二字词匹配到模型维度', () => {
    expect(matchDimensionName(' 数据要素与治理 ', dims)).toBe('数据要素与治理');
    expect(matchDimensionName('数据要素', dims)).toBe('数据要素与治理');
    expect(matchDimensionName('数据质量', dims)).toBe('数据要素与治理');
    expect(matchDimensionName('战略与目标', dims)).toBe('数智战略与治理');
    expect(matchDimensionName('智能应用', dims)).toBe('AI 与智能应用');
  });
  it('无法归入时返回 null，normalizeExtracted 丢弃并计数', () => {
    expect(matchDimensionName('客户满意度', dims)).toBeNull();
    const r = normalizeExtracted({ assessments: [{ dimension: '客户满意度', score: 3 }, { dimension: '数据质量', score: 2, level: '受管理级' }] }, undefined, ['起步级', '连接级', '数据驱动级', '智能协同级', '生态智能级'], dims);
    expect(r.dropped).toBe(1);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ dimension: '数据要素与治理', score: 2, level: 'L2 连接级' });
  });
});

describe('parseExtractJson', () => {
  it('容忍 ```json 围栏与前后说明文字', () => {
    expect(parseExtractJson('以下是结果：\n```json\n{"assessments":[{"dimension":"数据"}]}\n```\n完毕')).toEqual({ assessments: [{ dimension: '数据' }] });
  });

  it('输出被截断时丢掉最后一个不完整对象并补齐括号', () => {
    const truncated = '{"assessments":[{"dimension":"数据治理","score":2,"note":"标准未落地"},{"dimension":"数据架构","score":3,"note":"主数据已统';
    expect(parseExtractJson(truncated)).toEqual({ assessments: [{ dimension: '数据治理', score: 2, note: '标准未落地' }] });
  });

  it('无 JSON 或非法 JSON 时抛 422', () => {
    expect(() => parseExtractJson('没有结论')).toThrow(ApiError);
    try {
      parseExtractJson('{"assessments": [}');
    } catch (e) {
      expect((e as ApiError).status).toBe(422);
      expect((e as ApiError).code).toBe('EXTRACT_FAILED');
    }
  });
});

describe('normalizeExtracted', () => {
  it('钳制分数、按分数生成等级、过滤空证据并为消息证据补 ref', () => {
    const { rows } = normalizeExtracted(
      {
        assessments: [
          { dimension: '数据治理', score: 7, evidence: [{ kind: 'message', snippet: '引用对话' }, { snippet: '   ' }] },
          { dimension: '战略', score: 2, level: 'L2 连接级', note: '目标待量化', evidence: [] },
        ],
      },
      'u-1',
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ dimension: '数据治理', score: 5, level: 'L5 生态智能级' });
    expect(rows[0].evidence).toEqual([{ kind: 'message', ref: 'u-1', snippet: '引用对话' }]);
    expect(rows[1]).toMatchObject({ score: 2, level: 'L2 连接级', note: '目标待量化', evidence: [] });
  });

  it('模型给出的等级名称不采用，一律按分数映射', () => {
    const { rows } = normalizeExtracted({ assessments: [{ dimension: '数据', score: 3, level: '受管理级' }] });
    expect(rows[0].level).toBe('L3 数据驱动级');
  });

  it('无结论时返回空数组', () => {
    expect(normalizeExtracted({ assessments: [] }).rows).toEqual([]);
  });

  it('成效名称去重、去空并保留到评估行（供同步时连 affects 边）', () => {
    const { rows } = normalizeExtracted({ assessments: [{ dimension: '数据安全', score: 2, outcomes: [' 数据安全合规 ', '数据安全合规', '', '运营降本'] }] });
    expect(rows[0].outcomes).toEqual(['数据安全合规', '运营降本']);
    expect(normalizeExtracted({ assessments: [{ dimension: '数据安全', score: 2 }] }).rows[0].outcomes).toEqual([]);
  });
});

describe('renderTranscript', () => {
  it('标注角色与消息 id，跳过空消息，记录用户消息 id', () => {
    const { text, userRefs } = renderTranscript([
      { id: 'u1', role: 'user', content: '请评估' },
      { id: 'a1', role: 'assistant', content: '' },
      { id: 'a2', role: 'assistant', content: '结论如下' },
    ]);
    expect(text).toBe('[用户 | id=u1] 请评估\n\n[助手 | id=a2] 结论如下');
    expect(userRefs).toEqual(['u1']);
  });
});

describe('extractAssessments（mock 供应商）', () => {
  it('返回规范化后的维度评分并引用用户消息作为证据', async () => {
    process.env.LLM_PROVIDER = 'mock';
    const controller = new AbortController();
    const { rows, usage } = await extractAssessments([{ id: 'u9', role: 'user', content: '请给出成熟度评估' }], controller.signal);
    expect(usage.promptTokens).toBeGreaterThan(0);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0].dimension).toBeTruthy();
    expect(rows[0].evidence[0]).toMatchObject({ kind: 'message', ref: 'u9' });
  });
});

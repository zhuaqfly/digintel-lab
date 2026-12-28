import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { aggregate, checkAssertions, loadEvalCases, parseEvalFile, parseReview, runEval, weightedScore, type EvalCase, type EvalMessage } from './index.js';

const rubric = [
  { criterion: '结论有数据支撑', weight: 3 },
  { criterion: '建议可落地', weight: 1 },
];

describe('checkAssertions', () => {
  it('include / exclude 均忽略大小写', () => {
    const r = checkAssertions('现状：TODO 已清理。建议：下一步', { must_include: ['现状', 'todo'], must_exclude: ['placeholder'] });
    expect(r.map((x) => x.ok)).toEqual([true, true, true]);
    expect(r.map((x) => x.type)).toEqual(['include', 'include', 'exclude']);
  });

  it('缺失必含词或出现禁用词即失败', () => {
    const r = checkAssertions('只有结论', { must_include: ['建议'], must_exclude: ['TODO'] });
    expect(r.find((x) => x.type === 'include')?.ok).toBe(false);
    expect(checkAssertions('含 TODO', { must_include: [], must_exclude: ['todo'] })[0].ok).toBe(false);
  });

  it('占位词：少量标注「待补充」不算失败，占位行密集判失败并给出统计', () => {
    const rich = ['## 纪要', '| 访谈周期 | 待补充 |', '**访谈人**：待补充（笔记未记录）', '- 预算红线：访谈未涉及，待补充', '## 六、待补充信息与后续动作建议', '完善待补充字段后复核。', ...Array(60).fill('分析内容充实的一行，包含数据与事实。')].join('\n');
    expect(checkAssertions(rich, { must_include: [], must_exclude: ['TODO', '待补充'] }).every((a) => a.ok)).toBe(true);
    const template = ['## 1. 现状分析', '待补充', '## 2. 问题诊断', '待补充', '## 3. 改进建议', '待补充', '## 4. 实施计划', '待补充'].join('\n');
    const r = checkAssertions(template, { must_include: [], must_exclude: ['待补充'] });
    expect(r[0].ok).toBe(false);
    expect(r[0].detail).toContain('4/8');
  });

  it('非占位类禁用词仍按子串判定；词项支持「A|B」备选写法', () => {
    expect(checkAssertions('参考了 CMMI 模型', { must_include: [], must_exclude: ['CMMI'] })[0].ok).toBe(false);
    const r = checkAssertions('当前基础与主要举措（参考 CMMI）', { must_include: ['现状|当前|基础', '建议|举措'], must_exclude: ['CMMI|CMM'] });
    expect(r.map((a) => a.ok)).toEqual([true, true, false]);
  });
});

describe('parseReview', () => {
  it('解析标准 JSON', () => {
    const r = parseReview('{"scores":[{"criterion":"结论有数据支撑","score":4},{"criterion":"建议可落地","score":2}],"reason":"ok"}', rubric);
    expect(r.error).toBeUndefined();
    expect(r.scores.map((s) => s.score)).toEqual([4, 2]);
    expect(r.reason).toBe('ok');
  });

  it('容忍 ```json 围栏与前后杂文', () => {
    const text = '评审结果如下：\n```json\n{"scores":[{"criterion":"结论有数据支撑","score":5},{"criterion":"建议可落地","score":3}],"reason":"good"}\n```\n以上。';
    const r = parseReview(text, rubric);
    expect(r.error).toBeUndefined();
    expect(r.scores.map((s) => s.score)).toEqual([5, 3]);
  });

  it('非 JSON / 缺条目 / 越界 → 0 分并带 error', () => {
    const bad = parseReview('这不是 JSON', rubric);
    expect(bad.scores.every((s) => s.score === 0)).toBe(true);
    expect(bad.error).toBeTruthy();
    const partial = parseReview('{"scores":[{"criterion":"结论有数据支撑","score":4}],"reason":""}', rubric);
    expect(partial.scores.map((s) => s.score)).toEqual([4, 0]);
    expect(partial.error).toContain('建议可落地');
    const outOfRange = parseReview('{"scores":[{"criterion":"结论有数据支撑","score":9},{"criterion":"建议可落地","score":"高"}],"reason":""}', rubric);
    expect(outOfRange.scores.map((s) => s.score)).toEqual([0, 0]);
  });

  it('条目带权重后缀 / 空白差异 / 条目数一致时按顺序对应 → 正常计分', () => {
    const suffixed = parseReview('{"scores":[{"criterion":"结论有数据支撑（权重 3）","score":5},{"criterion":"建议 可落地","score":3}],"reason":"ok"}', rubric);
    expect(suffixed.scores.map((s) => s.score)).toEqual([5, 3]);
    expect(suffixed.error).toBeUndefined();
    const positional = parseReview('{"scores":[{"criterion":"1","score":4},{"criterion":"2","score":2}],"reason":"ok"}', rubric);
    expect(positional.scores.map((s) => s.score)).toEqual([4, 2]);
    expect(positional.error).toBeUndefined();
  });

  it('兼容映射写法 / 一层嵌套 / 小数与数字字符串 / 缩写条目', () => {
    const map = parseReview('{"scores":{"结论有数据支撑":5,"建议可落地":"3分"},"reason":"ok"}', rubric);
    expect(map.scores.map((s) => s.score)).toEqual([5, 3]);
    expect(map.error).toBeUndefined();
    const nested = parseReview('{"result":{"scores":[{"criterion":"结论有数据支撑","score":4.6},{"criterion":"建议 可落地","score":2}]},"reason":"x"}', rubric);
    expect(nested.scores.map((s) => s.score)).toEqual([5, 2]);
    const longRubric = [{ criterion: '改进建议具体到动作、责任人与时间', weight: 1 }, { criterion: '与行业均值或领先水平进行了对标', weight: 1 }];
    const abbr = parseReview('{"scores":[{"criterion":"改进建议具体到动作","score":4},{"criterion":"与行业均值或领先水平对标","score":2}],"reason":""}', longRubric);
    expect(abbr.scores.map((s) => s.score)).toEqual([4, 2]);
    expect(abbr.error).toBeUndefined();
  });

  it('输出被截断时按 criterion / score 键值对兜底；完全无法解析时附带原文片段', () => {
    const truncated = parseReview('{"scores":[{"criterion":"结论有数据支撑","score":4},{"criterion":"建议可落地","score":3}],"reason":"', rubric);
    expect(truncated.scores.map((s) => s.score)).toEqual([4, 3]);
    expect(parseReview('这不是 JSON', rubric).error).toContain('这不是 JSON');
  });
});

describe('weightedScore / aggregate', () => {
  it('按权重求均分', () => {
    expect(weightedScore([{ criterion: 'a', weight: 3, score: 4 }, { criterion: 'b', weight: 1, score: 2 }])).toBeCloseTo(3.5);
  });

  it('aggregate 统计通过与均分', () => {
    const s = aggregate([
      { name: 'a', passed: true, assertions: [], scores: [], rubricScore: 4, reason: '', output: '', latencyMs: 1 },
      { name: 'b', passed: false, assertions: [], scores: [], rubricScore: 2, reason: '', output: '', latencyMs: 1 },
    ]);
    expect(s).toMatchObject({ total: 2, passed: 1, failed: 1 });
    expect(s.avgScore).toBeCloseTo(3);
  });
});

describe('runEval', () => {
  const cases: EvalCase[] = [
    { name: 'pass', input: 'in-pass', must_include: ['现状'], must_exclude: [], rubric },
    { name: 'pass-high', input: 'in-pass-high', must_include: ['现状'], must_exclude: [], rubric },
    { name: 'assert-fail', input: 'in-assert', must_include: ['缺失词'], must_exclude: [], rubric },
    { name: 'review-fail', input: 'in-review', must_include: [], must_exclude: [], rubric },
  ];
  const reviewOf = (input: string) =>
    input === 'in-review'
      ? '无法评审'
      : input === 'in-assert'
        ? '{"scores":[{"criterion":"结论有数据支撑","score":5},{"criterion":"建议可落地","score":5}],"reason":"好"}'
        : '{"scores":[{"criterion":"结论有数据支撑","score":4},{"criterion":"建议可落地","score":4}],"reason":"好"}';
  const llm = async (messages: EvalMessage[]) => {
    if (!messages[0].content.includes('评审员')) return '现状：建议如下';
    const input = /# 用户输入\n(\S+)/.exec(messages[1].content)![1];
    return reviewOf(input);
  };

  it('通过 = 断言全过且加权均分 ≥ 3；评审失败按 0 分', async () => {
    const seen: string[] = [];
    const s = await runEval({ cases, systemPrompt: '系统', llm, onCase: (r) => { seen.push(r.name); } });
    expect(seen).toEqual(['pass', 'pass-high', 'assert-fail', 'review-fail']);
    expect(s.results.map((r) => r.passed)).toEqual([true, true, false, false]);
    expect(s.results[3].reviewError).toBeTruthy();
    expect(s.results[3].rubricScore).toBe(0);
    expect(s).toMatchObject({ total: 4, passed: 2, failed: 2 });
  });

  it('评审输出不合规时重试一次', async () => {
    let calls = 0;
    const llm = async (messages: EvalMessage[]) => {
      if (!messages[0].content.includes('评审员')) return '现状：建议如下';
      calls += 1;
      return calls === 1 ? '无法解析' : '{"scores":[{"criterion":"结论有数据支撑","score":4},{"criterion":"建议可落地","score":4}],"reason":"好"}';
    };
    const s = await runEval({ cases: [cases[0]], systemPrompt: '系统', llm });
    expect(calls).toBe(2);
    expect(s.results[0].reviewError).toBeUndefined();
    expect(s.results[0].passed).toBe(true);
  });
});

describe('用例文件', () => {
  it('结构不合法时抛错', () => {
    expect(() => parseEvalFile('skill: a\ncases: []', 'bad.yaml')).toThrow(/bad\.yaml/);
    expect(() => parseEvalFile('skill: a\ncases:\n  - name: x\n    input: y\n', 'bad.yaml')).toThrow(/rubric/);
  });

  it('加载 capabilities/evals：全部用例文件可解析且每条用例都有 rubric', async () => {
    const dir = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../capabilities/evals');
    const files = await loadEvalCases(dir);
    expect(files.length).toBeGreaterThanOrEqual(30);
    expect(files.every((f) => f.cases.length >= 1 && f.cases.every((c) => c.rubric.length > 0))).toBe(true);
  });
});

// 质量中心：6 个 checker 的通过 / 拦截用例 + 门禁编排
import { describe, expect, it } from 'vitest';
import type { Gate } from '@digintel/core';
import { parseDeliverableIR } from '@digintel/ir';
import {
  checkAssessmentConsistency,
  checkCoverageMatrix,
  checkDeliverableLint,
  checkEvidenceCompleteness,
  checkHumanConfirm,
  checkNumberAlignment,
  extractDimensionScores,
  extractMetrics,
  findHeadingJumps,
  runArtifactChecks,
  runGateChecks,
  type ArtifactLite,
  type AssessmentLite,
  type QualityData,
} from '@/lib/quality';

const SOURCE = { kind: 'message', ref: 'u1', label: '用户输入：请评估' } as const;

function goodIr() {
  return parseDeliverableIR({
    title: '评估报告',
    sections: [
      { heading: '一、现状', paragraphs: ['正文'], bullets: [], tables: [{ headers: ['维度', '现状'], rows: [['完整性', '80%']] }], sections: [] },
    ],
    sources: [SOURCE],
  });
}

function artifact(partial: Partial<ArtifactLite> = {}): ArtifactLite {
  return {
    id: 'a1',
    title: '评估报告',
    content: '# 评估报告\n\n## 一、现状\n\n正文\n\n| 维度 | 现状 |\n| --- | --- |\n| 完整性 | 80% |\n',
    ir: goodIr(),
    status: 'draft',
    ...partial,
  };
}

function assessment(partial: Partial<AssessmentLite> = {}): AssessmentLite {
  return { id: 'as1', dimension: '数据治理', score: 3, evidenceCount: 1, ...partial };
}

function data(partial: Partial<QualityData> = {}): QualityData {
  return { assessments: [assessment()], artifacts: [artifact()], expectedDeliverables: ['评估报告'], ...partial };
}

function gate(checker: string, severity: 'block' | 'warn' = 'block'): Gate {
  return { rule: '测试门禁', severity, checker } as Gate;
}

describe('evidence-completeness', () => {
  it('评估有证据且交付物有参考资料时通过', () => {
    expect(checkEvidenceCompleteness(data())).toEqual([]);
  });

  it('评估无证据、交付物无参考资料（IR 无效）时拦截并指明对象', () => {
    const issues = checkEvidenceCompleteness(
      data({ assessments: [assessment({ evidenceCount: 0 })], artifacts: [artifact({ id: 'a2', ir: null })] }),
    );
    expect(issues.map((i) => i.code)).toEqual(['evidence-completeness', 'evidence-completeness']);
    expect(issues.every((i) => i.severity === 'block')).toBe(true);
    expect(issues[0]).toMatchObject({ ref: 'as1' });
    expect(issues[0].message).toContain('数据治理');
    expect(issues[1]).toMatchObject({ ref: 'a2' });
  });
});

describe('assessment-consistency', () => {
  it('正文评分与评估结论一致时通过（「维度：3 分」与表格「| 维度 | 3 |」）', () => {
    expect(checkAssessmentConsistency(data({ artifacts: [artifact({ content: '数据治理：3 分' })] }))).toEqual([]);
    expect(checkAssessmentConsistency(data({ artifacts: [artifact({ content: '| 维度 | 分数 |\n| --- | --- |\n| 数据治理 | 3 |\n' })] }))).toEqual([]);
    expect(extractDimensionScores('数据治理综合评分 5 分；数据治理 1 分', '数据治理').sort()).toEqual([1, 5]);
    expect(extractDimensionScores('数据治理：3 项问题', '数据治理')).toEqual([]);
  });

  it('正文评分与评估结论不一致时拦截', () => {
    const issues = checkAssessmentConsistency(data({ artifacts: [artifact({ content: '数据治理：2 分' })] }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'assessment-consistency', severity: 'block', ref: 'a1' });
    expect(issues[0].message).toContain('2 分');
    expect(issues[0].message).toContain('3 分');
  });
});

describe('number-alignment', () => {
  it('同一指标数值一致时通过', () => {
    expect(extractMetrics('完整性：80%，及时性：1天')).toEqual(new Map([['完整性', new Set(['80'])], ['及时性', new Set(['1'])]]));
    expect(checkNumberAlignment(data({ artifacts: [artifact({ content: '完整性：80%。\n完整性：80.0%' })] }))).toEqual([]);
  });

  it('同一指标数值不一致时给出警告', () => {
    const issues = checkNumberAlignment(data({ artifacts: [artifact({ content: '摘要：完整性：80%\n正文：完整性: 85%' })] }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'number-alignment', severity: 'warn', ref: 'a1' });
    expect(issues[0].message).toContain('完整性');
  });
});

describe('deliverable-lint', () => {
  it('结构完整的交付物通过', () => {
    expect(checkDeliverableLint(data())).toEqual([]);
    expect(findHeadingJumps('# T\n## A\n### B\n## C')).toEqual([]);
  });

  it('空章节、表格列数不齐、IR 无效、标题跳级、占位内容均被拦截', () => {
    const ir = parseDeliverableIR({
      title: 'T',
      sections: [
        {
          heading: '一、现状',
          paragraphs: [],
          bullets: [],
          tables: [{ headers: ['a', 'b', 'c'], rows: [['1', '2']] }],
          sections: [{ heading: '二、建议', paragraphs: [], bullets: [], tables: [], sections: [] }],
        },
      ],
      sources: [SOURCE],
    });
    const issues = checkDeliverableLint(data({ artifacts: [artifact({ ir, content: '# T\n\n## 一、现状\n\n#### 跳级\n\nTODO 待补充' })] }));
    const messages = issues.map((i) => i.message);
    expect(messages.some((m) => m.includes('章节「二、建议」没有内容'))).toBe(true);
    expect(messages.some((m) => m.includes('第 1 行有 2 列，表头为 3 列'))).toBe(true);
    expect(messages.some((m) => m.includes('「跳级」层级跳级（H2 → H4）'))).toBe(true);
    expect(messages.some((m) => m.includes('占位内容：TODO、待补充'))).toBe(true);
    expect(issues.every((i) => i.code === 'deliverable-lint' && i.severity === 'block')).toBe(true);
    expect(checkDeliverableLint(data({ artifacts: [artifact({ ir: { nope: true } })] }))[0].message).toContain('结构化 IR 无效');
  });

  it('占位内容只匹配整行或标签行，正文中的"待补充"不误报', () => {
    const prose = artifact({ content: '# 报告\n\n## 一、现状\n\n访谈中客户表示部分数据口径待补充，建议后续补齐。\n' });
    expect(checkDeliverableLint(data({ artifacts: [prose] })).some((i) => i.message.includes('占位内容'))).toBe(false);
    for (const line of ['待补充', '- 待补充：', 'TODO: 实现第二章分析']) {
      const a = artifact({ content: `# 报告\n\n## 一、现状\n\n${line}\n` });
      expect(checkDeliverableLint(data({ artifacts: [a] })).some((i) => i.message.includes('占位内容'))).toBe(true);
    }
  });

  it('没有交付物时无法通过', () => {
    expect(checkDeliverableLint(data({ artifacts: [] }))[0].message).toBe('尚无交付物，无法通过质量检查');
  });
});

describe('coverage-matrix', () => {
  it('预期交付物均有对应交付物时通过', () => {
    expect(checkCoverageMatrix(data())).toEqual([]);
  });

  it('缺少预期交付物时拦截', () => {
    const issues = checkCoverageMatrix(data({ expectedDeliverables: ['评估报告', '改进方案'] }));
    expect(issues).toEqual([{ code: 'coverage-matrix', severity: 'block', message: '缺少预期交付物：改进方案' }]);
  });
});

describe('human-confirm', () => {
  it('经理确认或已有已审批交付物时通过', () => {
    expect(checkHumanConfirm('客户确认', true)).toEqual([]);
    expect(runGateChecks([gate('human-confirm')], data({ artifacts: [artifact({ status: 'approved' })] }))).toEqual([]);
  });

  it('未确认时拦截', () => {
    expect(runGateChecks([gate('human-confirm')], data())).toEqual([{ code: 'human-confirm', severity: 'block', message: '需人工确认：测试门禁' }]);
  });
});

describe('runGateChecks / runArtifactChecks', () => {
  it('严重级别以门禁配置为准；未知检查器不做自动检查', () => {
    const issues = runGateChecks([gate('evidence-completeness', 'warn'), gate('fact-coverage', 'block')], data({ assessments: [assessment({ evidenceCount: 0 })] }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'evidence-completeness', severity: 'warn' });
  });

  it('生成交付物时执行 lint / 数字 / 证据检查：有来源且结构完整则无问题', () => {
    expect(runArtifactChecks(artifact(), [assessment()])).toEqual([]);
    expect(runArtifactChecks(artifact({ ir: null }), [assessment()]).map((i) => i.code)).toEqual(['deliverable-lint', 'evidence-completeness']);
  });
});

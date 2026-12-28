// 分析页 / 成熟度页的纯函数测试：雷达图标签拆行、优先级矩阵气泡合并
import { describe, expect, it } from 'vitest';
import { groupBubbles } from './AnalysisPanels';
import { splitLabel } from './MaturityTab';
import type { Node } from './types';

type Entry = Parameters<typeof groupBubbles>[0][number];
const node = (id: string, name = id): Node => ({ id, name, enterpriseId: 'e1', type: 'assessment', status: 'confirmed' });
const entry = (id: string, difficulty: number, impact: number, responded = false): Entry =>
  ({ assessment: node(id), difficulty, impact, quadrant: '', capabilities: [], outcomes: [], responses: [], engagements: responded ? [node(`r-${id}`)] : [] }) as unknown as Entry;

describe('splitLabel（雷达图轴标签两行显示）', () => {
  it('五个字以内不拆', () => {
    expect(splitLabel('技术平台')).toEqual(['技术平台']);
  });
  it('超过五个字在「与」处拆成两行', () => {
    expect(splitLabel('数智战略与治理')).toEqual(['数智战略', '与治理']);
    expect(splitLabel('AI 与智能应用')).toEqual(['AI ', '与智能应用']);
  });
  it('没有「与」的长标签原样返回', () => {
    expect(splitLabel('业务流程场景优化')).toEqual(['业务流程场景优化']);
  });
});

describe('groupBubbles（优先级矩阵同位置合并）', () => {
  it('同难度、同影响面的评估合并为一个气泡，并汇总回应状态（全回应 / 未回应 / 部分）', () => {
    const groups = groupBubbles([entry('a', 2, 3), entry('b', 2, 3), entry('c', 2, 3, true), entry('d', 1, 1), entry('e', 1, 1), entry('f', 0, 0, true)]);
    expect(groups.map((g) => g.key)).toEqual(['2|3', '1|1', '0|0']);
    const mixed = groups[0];
    expect(mixed.entries.map((e) => e.assessment.id).sort()).toEqual(['a', 'b', 'c']);
    expect(mixed.responded).toBe('mixed');
    expect(groups[1].responded).toBe('none');
    expect(groups[2].responded).toBe('all');
  });
  it('没有评估时返回空数组', () => {
    expect(groupBubbles([])).toEqual([]);
  });
});

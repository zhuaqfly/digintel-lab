import { describe, expect, it } from 'vitest';
import type { CardinalityDef, OntologySchema, PropertyDef, RelationTypeDef } from '@digintel/core';
import { cardinalityText, propertyText, relationPairs, typeName, wrapText } from './modelText';

const schema = { nodeTypes: [{ key: 'goal', name: '目标' }, { key: 'outcome', name: '成效' }] } as unknown as OntologySchema;
const rel = (patch: Partial<RelationTypeDef>): RelationTypeDef => ({ key: 'intends', name: '意图实现', from: ['goal'], to: ['outcome'], ...patch } as RelationTypeDef);

describe('wrapText', () => {
  it('中文按宽度折行，每行不超过上限', () => {
    expect(wrapText('为什么转做什么靠什么', 5)).toEqual(['为什么转做', '什么靠什么']);
  });

  it('ASCII 按 0.55 计宽，英文单词不拆开', () => {
    expect(wrapText('DCMM 数据管理能力成熟度评估模型 DCMM', 6)).toEqual(['DCMM 数据管', '理能力成熟度', '评估模型', 'DCMM']);
  });

  it('闭合标点不落到行首', () => {
    expect(wrapText('目标（成效）', 3)).toEqual(['目标', '（成', '效）']);
  });

  it('空文本与超长单词：空返回空数组，超长单词独占一行', () => {
    expect(wrapText('', 10)).toEqual([]);
    expect(wrapText('abcdefghij', 4)).toEqual(['abcdefghij']);
  });
});

describe('relationPairs', () => {
  it('有 pairs 按 pairs，否则按 from × to 组合', () => {
    expect(relationPairs(rel({ pairs: [{ from: 'goal', to: 'outcome' }] }))).toEqual([{ from: 'goal', to: 'outcome' }]);
    expect(relationPairs(rel({ from: ['goal', 'outcome'], to: ['goal', 'outcome'] }))).toHaveLength(4);
  });
});

describe('cardinalityText', () => {
  it('起点 / 终点基数与不允许成环', () => {
    const c = (patch: Partial<CardinalityDef>) => ({ source: 'from', min: 0, max: 1, ...patch }) as CardinalityDef;
    expect(cardinalityText(c({}))).toBe('每个起点 0–1');
    expect(cardinalityText(c({ source: 'to', min: 1, max: undefined }))).toBe('每个终点 1–n');
    expect(cardinalityText(c({ source: 'none' }))).toBe('不允许成环');
  });
});

describe('typeName / propertyText', () => {
  it('类型名回退到 key；属性按数据类型显示', () => {
    expect(typeName(schema, 'goal')).toBe('目标');
    expect(typeName(schema, 'unknown')).toBe('unknown');
    const p = (patch: Partial<PropertyDef>) => ({ name: 'x', datatype: 'string', ...patch }) as PropertyDef;
    expect(propertyText(schema, p({}))).toBe('文本');
    expect(propertyText(schema, p({ datatype: 'enum', enum: ['a', 'b'] }))).toBe('a | b');
    expect(propertyText(schema, p({ datatype: 'ref', refType: 'goal' }))).toBe('引用「目标」');
  });
});

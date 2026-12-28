// 本体模型页面（模型图与各页签）共用的文字格式化与折行；纯函数，无 React 依赖

import type { CardinalityDef, OntologySchema, PropertyDef, RelationTypeDef } from '@digintel/core';

export const CATEGORY_NAMES: Record<string, string> = { structural: '结构', integrity: '完整性', compliance: '合规', financial: '财务', measurement: '度量' };
export const DATATYPE_NAMES: Record<PropertyDef['datatype'], string> = { string: '文本', number: '数值', boolean: '是 / 否', enum: '枚举', ref: '引用', date: '日期' };

export function typeName(schema: OntologySchema, key: string): string {
  return schema.nodeTypes.find((t) => t.key === key)?.name ?? key;
}

/** 枚举值的显示名：有中文用中文，否则原值 */
export function enumLabel(p: Pick<PropertyDef, 'enumLabels'>, value: string): string {
  return p.enumLabels?.[value] ?? value;
}

export function propertyText(schema: OntologySchema, p: PropertyDef): string {
  if (p.datatype === 'enum') return p.enum?.map((v) => enumLabel(p, v)).join(' | ') ?? '枚举';
  if (p.datatype === 'ref') return `引用${p.refType ? `「${typeName(schema, p.refType)}」` : ''}`;
  return DATATYPE_NAMES[p.datatype];
}

export function cardinalityText(c: CardinalityDef): string {
  if (c.source === 'none') return '不允许成环';
  return `每个${c.source === 'from' ? '起点' : '终点'} ${c.min ?? 0}–${c.max ?? 'n'}`;
}

/** 关系在类型层面的连线：有 pairs 按 pairs，否则按 from × to 组合 */
export function relationPairs(r: RelationTypeDef): { from: string; to: string }[] {
  return r.pairs?.length ? r.pairs : r.from.flatMap((from) => r.to.map((to) => ({ from, to })));
}

const NO_BREAK_BEFORE = '）)，。、；：」』';
const NO_BREAK_AFTER = '（(「『';
const charWidth = (c: string) => (c.charCodeAt(0) < 128 ? 0.55 : 1);

/** 按显示宽度折行（中文算 1，ASCII 算 0.55）：英文单词不拆，闭合标点不落到行首 */
export function wrapText(text: string, max: number): string[] {
  // 先切成「单元」：英文单词、标点后的闭合符号、开括号与其后一个字不拆开
  const units: string[] = [];
  for (const ch of text) {
    const prev = units[units.length - 1];
    const prevLast = prev?.charAt(prev.length - 1) ?? '';
    const joinWord = prev && ch !== ' ' && ch.charCodeAt(0) < 128 && prevLast.charCodeAt(0) < 128 && prevLast !== ' ';
    const joinPunct = prev && NO_BREAK_BEFORE.includes(ch);
    const joinOpen = prev && prev.length === 1 && NO_BREAK_AFTER.includes(prev);
    if (joinWord || joinPunct || joinOpen) units[units.length - 1] = prev + ch;
    else units.push(ch);
  }
  const lines: string[] = [];
  let line = '';
  let width = 0;
  for (const u of units) {
    const uw = [...u].reduce((n, c) => n + charWidth(c), 0);
    if (width + uw > max && line.trim()) {
      lines.push(line.trimEnd());
      line = '';
      width = 0;
    }
    line += u;
    width += uw;
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}

// 知识库脱敏：资料入库前遮蔽手机号 / 身份证 / 银行卡 / 邮箱，并可按设置追加正则；只改知识库文本，原文件不动
// 参数即系统设置的 knowledge 组
export interface RedactOptions {
  redactEnabled: boolean;
  /** 额外规则（正则源码）：匹配内容整体替换为 [已脱敏] */
  redactPatterns: string[];
}

export interface RedactResult {
  text: string;
  /** 遮蔽的片段数 */
  count: number;
}

interface Rule {
  re: RegExp;
  mask: (m: string) => string;
}

/** 内置规则按顺序执行：身份证先于银行卡，避免 18 位身份证被当作卡号 */
const RULES: Rule[] = [
  { re: /(?<![\dA-Za-z])\d{17}[\dXx](?![\dA-Za-z])/g, mask: (m) => `${m.slice(0, 6)}********${m.slice(-4)}` },
  { re: /(?<!\d)1[3-9]\d{9}(?!\d)/g, mask: (m) => `${m.slice(0, 3)}****${m.slice(-4)}` },
  { re: /(?<!\d)(?:\d{4} ){3,4}\d{1,4}(?!\d)|(?<!\d)\d{16,19}(?!\d)/g, mask: (m) => `**** **** **** ${m.replace(/\D/g, '').slice(-4)}` },
  { re: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, mask: (m) => `***@${m.slice(m.indexOf('@') + 1)}` },
];

export function redactText(text: string, opts: RedactOptions): RedactResult {
  if (!opts.redactEnabled) return { text, count: 0 };
  let out = text;
  let count = 0;
  const rules: Rule[] = [...RULES, ...opts.redactPatterns.map((p) => ({ re: new RegExp(p, 'g'), mask: () => '[已脱敏]' }))];
  for (const rule of rules) {
    out = out.replace(rule.re, (m) => {
      count += 1;
      return rule.mask(m);
    });
  }
  return { text: out, count };
}

// 关键词计分（纯函数，无 DB 依赖，便于单测）
export interface WeightedTerm {
  term: string;
  weight: number;
}

const TOKEN = /([a-z0-9][a-z0-9_-]{1,})|([\u4e00-\u9fa5]{2,})/g;

/** 把查询拆成带权重的关键词：英文 / 数字词权重 1；中文连续段权重 2，3 字以上的段落再拆成 2-gram（权重 0.4），长句才不会因为整段不匹配而零命中 */
export function queryTerms(query: string): WeightedTerm[] {
  const terms: WeightedTerm[] = [];
  const seen = new Set<string>();
  const push = (term: string, weight: number) => {
    if (!term || seen.has(term)) return;
    seen.add(term);
    terms.push({ term, weight });
  };
  for (const m of query.toLowerCase().matchAll(TOKEN)) {
    if (m[1]) push(m[1], 1);
    const zh = m[2];
    if (zh) {
      push(zh, 2);
      if (zh.length >= 3) {
        for (let i = 0; i + 2 <= zh.length; i++) push(zh.slice(i, i + 2), 0.4);
      }
    }
  }
  return terms;
}

/** 单块关键词得分：命中词权重 × 频次加成（最多 3 次封顶） */
export function scoreText(text: string, terms: WeightedTerm[]): number {
  const hay = text.toLowerCase();
  let score = 0;
  for (const t of terms) {
    let count = 0;
    let idx = hay.indexOf(t.term);
    while (idx >= 0) {
      count++;
      idx = hay.indexOf(t.term, idx + t.term.length);
    }
    if (count) score += t.weight * (1 + Math.min(count - 1, 3) * 0.25);
  }
  return score;
}

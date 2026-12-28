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

/** 同义词权重：标准词权重 × 该系数（同义词命中略弱于原词命中） */
const SYNONYM_WEIGHT = 0.8;

/** 解析管理员配置的同义词表（每行「标准词:同义词1,同义词2」，中英文冒号 / 逗号均可）→ 标准词 → 同义词列表；同一标准词多行合并，格式错误的行忽略 */
export function parseSynonyms(lines: string[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const line of lines) {
    const [head, ...rest] = line.split(/[:：]/);
    const canonical = head.trim().toLowerCase();
    const syns = rest
      .join(':')
      .split(/[,，]/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s && s !== canonical);
    if (canonical && syns.length) map.set(canonical, [...new Set([...(map.get(canonical) ?? []), ...syns])]);
  }
  return map;
}

/** 同义词扩展：查询词整词命中标准词时追加同义词（权重 × 0.8）；长中文段包含标准词时按 2-gram 权重追加；已有词不重复 */
export function expandTerms(terms: WeightedTerm[], synonyms: Map<string, string[]>): WeightedTerm[] {
  if (!synonyms.size) return terms;
  const out = [...terms];
  const seen = new Set(terms.map((t) => t.term));
  const add = (term: string, weight: number) => {
    if (seen.has(term)) return;
    seen.add(term);
    out.push({ term, weight });
  };
  for (const t of terms) {
    for (const [key, syns] of synonyms) {
      const weight = t.term === key ? t.weight * SYNONYM_WEIGHT : t.term.length >= 3 && t.term.includes(key) ? 0.4 * SYNONYM_WEIGHT : 0;
      if (weight) for (const s of syns) add(s, weight);
    }
  }
  return out;
}

// 知识检索：范围 = 全局 + 本项目；关键词计分（ILIKE 预筛 + 命中词加权 + 标题加权），支持管理员配置的同义词扩展。
// 向量检索：当前网关未提供 embedding 模型（m0 探测结论），LLM_EMBEDDING_MODEL 留空 → 仅关键词；后续接入时在此处融合向量结果。
import { prisma } from '@digintel/db';
import { getSettings } from '@/lib/settings';
import { expandTerms, parseSynonyms, queryTerms, scoreText, type WeightedTerm } from './scoring';
import { windowAround } from './chunk';
import type { KnowledgeKind } from './indexer';

export { queryTerms, scoreText } from './scoring';

export interface KnowledgeHit {
  id: string;
  chunkId: string;
  title: string;
  source: string;
  kind: string;
  domainId: string | null;
  snippet: string;
  score: number;
}

export interface SearchInput {
  projectId?: string | null;
  query: string;
  topK?: number;
  /** 命中条目的 domainId 在此列表中时加权 */
  domainIds?: string[];
}

/** 标题命中乘以该系数：标题高度概括条目主题，命中说明条目与问题直接相关 */
const TITLE_BOOST = 1.5;

/** 实际使用的检索词（查询词 + 同义词扩展）；检索测试接口回显给管理员，便于调试同义词配置 */
export function termsFor(query: string, synonyms: string[]): WeightedTerm[] {
  return expandTerms(queryTerms(query), parseSynonyms(synonyms));
}

export async function searchKnowledge(input: SearchInput): Promise<KnowledgeHit[]> {
  const { knowledge } = await getSettings();
  const terms = termsFor(input.query, knowledge.synonyms);
  if (!terms.length) return [];
  const topK = input.topK ?? knowledge.topK;

  const chunks = await prisma.knowledgeChunk.findMany({
    where: {
      item: { OR: [{ projectId: null }, ...(input.projectId ? [{ projectId: input.projectId }] : [])] },
      OR: terms.map((t) => ({ text: { contains: t.term, mode: 'insensitive' } })),
    },
    select: { id: true, seq: true, text: true, item: { select: { id: true, title: true, source: true, kind: true, domainId: true } } },
  });

  const domainIds = new Set(input.domainIds ?? []);
  const best = new Map<string, KnowledgeHit>();
  for (const c of chunks) {
    // 正文得分 + 标题得分（标题命中同样计入，仅标题相关的条目也能进入结果）
    let score = scoreText(c.text, terms) + scoreText(c.item.title, terms) * TITLE_BOOST;
    if (c.item.domainId && domainIds.has(c.item.domainId)) score *= 1.25;
    // 长块轻微降权，避免整篇注入的条目挤占短小精悍的条目
    if (score > 0 && c.text.length > 3000) score *= 0.9;
    // 条目类型加权（未知类型按 1）
    score *= knowledge.kindWeights[c.item.kind as KnowledgeKind] ?? 1;
    const prev = best.get(c.item.id);
    if (!prev || score > prev.score) {
      best.set(c.item.id, {
        id: c.item.id,
        chunkId: c.id,
        title: c.item.title,
        source: c.item.source,
        kind: c.item.kind,
        domainId: c.item.domainId,
        snippet: windowAround(c.text, terms),
        score: Math.round(score * 100) / 100,
      });
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, topK);
}

// 知识检索：范围 = 全局 + 本项目；关键词计分（ILIKE 预筛 + 命中词加权 + 标题加权），支持管理员配置的同义词扩展。
// 向量混合：已配置 embedding 模型且向量权重 > 0 时，查询向量化后按余弦相似度取候选，两侧得分各自归一化后加权融合（见 mergeHybridScores）；
// 未配置 / 向量化失败 / 权重为 0 时与原先完全一致，仅关键词检索。
import { prisma } from '@digintel/db';
import { getSettings } from '@/lib/settings';
import { embedWithUsage, loadEmbeddingConfig, toVectorLiteral, type EmbeddingConfig } from '@/lib/llm/embeddings';
import { expandTerms, parseSynonyms, queryTerms, scoreText, type WeightedTerm } from './scoring';
import { windowAround } from './chunk';
import { recordEmbeddingUsage } from './vectors';
import type { KnowledgeKind } from './indexer';
import type { AppSettings } from '@/lib/settings';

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
  /** 混合检索时的得分拆解：关键词原始得分 / 向量得分（均已含类型与主题域加权），只在一侧出现的条目另一侧为 null；仅关键词检索时无此字段 */
  parts?: { keyword: number | null; vector: number | null };
}

export interface SearchInput {
  projectId?: string | null;
  query: string;
  topK?: number;
  /** 命中条目的 domainId 在此列表中时加权 */
  domainIds?: string[];
  /** 发起检索的用户：混合检索时查询向量化用量记到该用户（系统触发的检索回归 / 启动任务不传） */
  userId?: string;
}

/** 标题命中乘以该系数：标题高度概括条目主题，命中说明条目与问题直接相关 */
const TITLE_BOOST = 1.5;
/** 向量候选条数 = topK × 该倍数（多于最终条数，便于与关键词结果融合后再截取） */
const VECTOR_CANDIDATE_FACTOR = 3;

let warnedQueryEmbedding = false;

/** 实际使用的检索词（查询词 + 同义词扩展）；检索测试接口回显给管理员，便于调试同义词配置 */
export function termsFor(query: string, synonyms: string[]): WeightedTerm[] {
  return expandTerms(queryTerms(query), parseSynonyms(synonyms));
}

/** 条目级附加系数：主题域加权 × 条目类型加权（关键词与向量候选共用） */
function itemMultiplier(kind: string, domainId: string | null, domainIds: Set<string>, knowledge: AppSettings['knowledge']): number {
  let m = knowledge.kindWeights[kind as KnowledgeKind] ?? 1;
  if (domainId && domainIds.has(domainId)) m *= 1.25;
  return m;
}

/** 关键词检索：ILIKE 预筛 + 计分，每个条目取最高得分的分块 */
async function keywordSearch(input: SearchInput, terms: WeightedTerm[], knowledge: AppSettings['knowledge']): Promise<KnowledgeHit[]> {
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
    // 长块轻微降权，避免整篇注入的条目挤占短小精悍的条目
    if (score > 0 && c.text.length > 3000) score *= 0.9;
    // 命中条目所属主题域加权 × 条目类型加权（未知类型按 1）
    score *= itemMultiplier(c.item.kind, c.item.domainId, domainIds, knowledge);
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
  return [...best.values()].sort((a, b) => b.score - a.score);
}

/**
 * 纯函数：关键词得分与向量相似度各自按本侧最高分归一化到 0–1 后加权求和（混合得分 = 权重 × 向量 + (1 − 权重) × 关键词），
 * 只在一侧出现的条目另一侧记 0；返回 条目 id → 混合得分。任一侧为空时该侧贡献为 0（调用方应在向量侧为空时直接用关键词原始得分）。
 */
export function mergeHybridScores(keyword: { id: string; score: number }[], vector: { id: string; score: number }[], vectorWeight: number): Map<string, number> {
  const maxKeyword = Math.max(0, ...keyword.map((h) => h.score));
  const maxVector = Math.max(0, ...vector.map((h) => h.score));
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const out = new Map<string, number>();
  for (const h of keyword) out.set(h.id, (out.get(h.id) ?? 0) + (maxKeyword > 0 ? (1 - vectorWeight) * clamp(h.score / maxKeyword) : 0));
  for (const h of vector) out.set(h.id, (out.get(h.id) ?? 0) + (maxVector > 0 ? vectorWeight * clamp(h.score / maxVector) : 0));
  return out;
}

interface VectorRow {
  id: string;
  text: string;
  itemId: string;
  title: string;
  source: string;
  kind: string;
  domainId: string | null;
  similarity: number;
}

/** 向量检索：查询向量化后在同一范围（全局 + 本项目）内按余弦相似度取候选，每个条目取最相似的分块并应用同样的主题域 / 类型加权；失败返回 null（降级为关键词） */
async function vectorSearch(config: EmbeddingConfig, input: SearchInput, terms: WeightedTerm[], knowledge: AppSettings['knowledge'], limit: number): Promise<KnowledgeHit[] | null> {
  const started = Date.now();
  try {
    const { vectors, promptTokens } = await embedWithUsage(config, [input.query]);
    const queryVector = vectors[0];
    // 查询向量化的用量记到发起检索的用户（用量记录失败不影响检索）
    if (input.userId) await recordEmbeddingUsage(config, promptTokens, Date.now() - started, input.userId);
    const literal = toVectorLiteral(queryVector);
    // projectId 为空 = 仅全局；传入 '' 不会匹配任何条目（id 为 uuid），故同一 SQL 覆盖两种范围
    const rows = await prisma.$queryRaw<VectorRow[]>`
      SELECT c.id, c.text, i.id AS "itemId", i.title, i.source, i.kind, i."domainId",
             1 - (c.embedding <=> ${literal}::vector) AS similarity
      FROM "KnowledgeChunk" c
      JOIN "KnowledgeItem" i ON i.id = c."itemId"
      WHERE c.embedding IS NOT NULL AND c."embeddingModel" = ${config.model}
        AND (i."projectId" IS NULL OR i."projectId" = ${input.projectId ?? ''})
      ORDER BY c.embedding <=> ${literal}::vector
      LIMIT ${limit}
    `;
    const domainIds = new Set(input.domainIds ?? []);
    const best = new Map<string, KnowledgeHit>();
    for (const r of rows) {
      const similarity = Number(r.similarity);
      const score = similarity * itemMultiplier(r.kind, r.domainId, domainIds, knowledge);
      const prev = best.get(r.itemId);
      if (!prev || score > prev.score) {
        best.set(r.itemId, { id: r.itemId, chunkId: r.id, title: r.title, source: r.source, kind: r.kind, domainId: r.domainId, snippet: windowAround(r.text, terms), score: Math.round(score * 1000) / 1000 });
      }
    }
    return [...best.values()];
  } catch (e) {
    if (!warnedQueryEmbedding) {
      warnedQueryEmbedding = true;
      console.warn('[kb] 查询向量化 / 向量检索失败，本次按关键词检索：', e instanceof Error ? e.message : e);
    }
    return null;
  }
}

/** 混合：按条目取融合得分并附得分拆解；条目在关键词结果中时沿用其命中摘要，否则取向量候选的分块 */
function mergeHits(keyword: KnowledgeHit[], vector: KnowledgeHit[], vectorWeight: number): KnowledgeHit[] {
  const byKeyword = new Map(keyword.map((h) => [h.id, h]));
  const byVector = new Map(vector.map((h) => [h.id, h]));
  const scores = mergeHybridScores(keyword, vector, vectorWeight);
  return [...scores]
    .map(([id, score]) => ({ ...(byKeyword.get(id) ?? byVector.get(id)!), score: Math.round(score * 1000) / 1000, parts: { keyword: byKeyword.get(id)?.score ?? null, vector: byVector.get(id)?.score ?? null } }))
    .sort((a, b) => b.score - a.score);
}

export async function searchKnowledge(input: SearchInput): Promise<KnowledgeHit[]> {
  const { knowledge } = await getSettings();
  const terms = termsFor(input.query, knowledge.synonyms);
  const topK = input.topK ?? knowledge.topK;
  const keyword = terms.length ? await keywordSearch(input, terms, knowledge) : [];

  // 向量权重为 0 或未配置 embedding 模型 → 仅关键词（与引入向量前的行为完全一致）
  if (!(knowledge.vectorWeight > 0)) return keyword.slice(0, topK);
  const config = await loadEmbeddingConfig();
  if (!config) return keyword.slice(0, topK);
  const vector = await vectorSearch(config, input, terms, knowledge, topK * VECTOR_CANDIDATE_FACTOR);
  // 没有向量候选（尚未向量化 / 查询向量化失败）→ 保留关键词原始得分
  if (!vector?.length) return keyword.slice(0, topK);
  return mergeHits(keyword, vector, knowledge.vectorWeight).slice(0, topK);
}

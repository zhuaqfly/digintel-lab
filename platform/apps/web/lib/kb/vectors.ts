// 知识分块向量化：分块重建后即时向量化 + 进程内一次回填（向量缺失 / embedding 模型已变更）；
// 向量写入 pgvector 列只能经原生 SQL；任何失败只告警，相关分块继续按关键词检索
// 用量：传入操作用户（userId）的向量化调用记一条 UsageRecord（purpose = embedding，模型 = embedding 模型，只有输入 token）；服务启动回填无操作用户，不记录
import { prisma } from '@digintel/db';
import type { RetrievalRerunResult } from '@/lib/evals';
import { EMBEDDING_BATCH, embedWithUsage, loadEmbeddingConfig, toVectorLiteral, type EmbeddingConfig } from '@/lib/llm/embeddings';
import { estimateCost } from '@/lib/llm/pricing';
import { getSettings } from '@/lib/settings';

/**
 * 记录一次向量化调用的用量：purpose = embedding，provider / 单价取模型网关设置（embedding 可配独立网关，但用量看板按模型汇总）；
 * 成本 = 输入 token × 该 embedding 模型单价（/admin/settings 自定义或内置表，未收录为 null）。失败只告警，不影响已落库的向量。
 */
export async function recordEmbeddingUsage(config: EmbeddingConfig, promptTokens: number, latencyMs: number, userId: string): Promise<void> {
  try {
    const { llm } = await getSettings();
    const usage = { promptTokens, completionTokens: 0 };
    await prisma.usageRecord.create({ data: { userId, purpose: 'embedding', provider: llm.provider, model: config.model, ...usage, cost: estimateCost(config.model, usage, llm.prices), latencyMs } });
  } catch (e) {
    console.warn('[kb] 向量化用量记录失败：', e instanceof Error ? e.message : e);
  }
}

/** 把一组向量按分块 id 写入（embedding 为 pgvector 列，Prisma Client 不支持直接写入） */
async function storeEmbeddings(rows: { id: string; vector: number[] }[], model: string): Promise<void> {
  for (const { id, vector } of rows) {
    await prisma.$executeRaw`UPDATE "KnowledgeChunk" SET embedding = ${toVectorLiteral(vector)}::vector, "embeddingModel" = ${model} WHERE id = ${id}`;
  }
}

/** 一组（≤ 一批）分块向量化并落库；失败只告警并返回 false；传入 userId 时记录用量 */
export async function embedChunks(config: EmbeddingConfig, rows: { id: string; text: string }[], userId?: string): Promise<boolean> {
  if (!rows.length) return true;
  const started = Date.now();
  try {
    const { vectors, promptTokens } = await embedWithUsage(config, rows.map((r) => r.text));
    await storeEmbeddings(rows.map((r, i) => ({ id: r.id, vector: vectors[i] })), config.model);
    if (userId) await recordEmbeddingUsage(config, promptTokens, Date.now() - started, userId);
    return true;
  } catch (e) {
    console.warn(`[kb] 知识分块向量化失败（${rows.length} 块按关键词检索）：`, e instanceof Error ? e.message : e);
    return false;
  }
}

/** 条目分块重建后向量化其全部分块；未配置 embedding 模型时不做任何事 */
export async function embedItemChunks(itemId: string, userId?: string): Promise<void> {
  const config = await loadEmbeddingConfig();
  if (!config) return;
  const rows = await prisma.knowledgeChunk.findMany({ where: { itemId }, select: { id: true, text: true }, orderBy: { seq: 'asc' } });
  for (let i = 0; i < rows.length; i += EMBEDDING_BATCH) await embedChunks(config, rows.slice(i, i + EMBEDDING_BATCH), userId);
}

/** 进程内一次回填：为尚无向量、或向量由其它模型生成的分块重新向量化（已配置 embedding 模型时）；返回向量化 / 失败块数 */
export async function backfillChunkEmbeddings(userId?: string): Promise<{ embedded: number; failed: number }> {
  const config = await loadEmbeddingConfig();
  if (!config) return { embedded: 0, failed: 0 };
  const stale = await prisma.knowledgeChunk.findMany({
    where: { OR: [{ embeddingModel: null }, { embeddingModel: { not: config.model } }] },
    select: { id: true, text: true },
    orderBy: { id: 'asc' },
  });
  let embedded = 0;
  let failed = 0;
  for (let i = 0; i < stale.length; i += EMBEDDING_BATCH) {
    const batch = stale.slice(i, i + EMBEDDING_BATCH);
    if (await embedChunks(config, batch, userId)) embedded += batch.length;
    else failed += batch.length;
  }
  return { embedded, failed };
}

export interface EmbeddingStatus {
  configured: boolean;
  model: string | null;
  embedded: number;
  total: number;
  pending: number;
}

/** 纯函数：由 embedding 配置与分块计数得出覆盖状态；未配置时全部为 0（界面只提示未配置） */
export function embeddingCoverage(config: EmbeddingConfig | null, embedded: number, total: number): EmbeddingStatus {
  if (!config) return { configured: false, model: null, embedded: 0, total: 0, pending: 0 };
  return { configured: true, model: config.model, embedded, total, pending: total - embedded };
}

/** 向量化覆盖状态：已配置 embedding 模型时统计总块数与当前模型已向量化块数；未配置时不查库 */
export async function embeddingStatus(): Promise<EmbeddingStatus> {
  const config = await loadEmbeddingConfig();
  if (!config) return embeddingCoverage(null, 0, 0);
  const [total, embedded] = await Promise.all([prisma.knowledgeChunk.count(), prisma.knowledgeChunk.count({ where: { embeddingModel: config.model } })]);
  return embeddingCoverage(config, embedded, total);
}

/**
 * 重新向量化并重跑检索回归（设置页手动触发 / 保存模型网关配置后共用）：使门禁按最新向量结果判定而无需再去评测页手动运行。
 * 有新向量落库 = 检索结果必然变化，强制重跑；否则仅在最近一次运行已过期（如清除 / 更换模型后尚未重跑）时重跑。
 */
export async function backfillAndReevaluate(userId?: string): Promise<{ embedded: number; failed: number; eval: RetrievalRerunResult }> {
  const r = await backfillChunkEmbeddings(userId);
  const { rerunRetrievalEval } = await import('@/lib/evals');
  return { ...r, eval: await rerunRetrievalEval({ knowledgeChanged: r.embedded > 0 }) };
}

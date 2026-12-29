// 知识分块向量化：分块重建后即时向量化 + 进程内一次回填（向量缺失 / embedding 模型已变更）；
// 向量写入 pgvector 列只能经原生 SQL；任何失败只告警，相关分块继续按关键词检索
import { prisma } from '@digintel/db';
import { EMBEDDING_BATCH, embedWith, loadEmbeddingConfig, toVectorLiteral, type EmbeddingConfig } from '@/lib/llm/embeddings';

/** 把一组向量按分块 id 写入（embedding 为 pgvector 列，Prisma Client 不支持直接写入） */
async function storeEmbeddings(rows: { id: string; vector: number[] }[], model: string): Promise<void> {
  for (const { id, vector } of rows) {
    await prisma.$executeRaw`UPDATE "KnowledgeChunk" SET embedding = ${toVectorLiteral(vector)}::vector, "embeddingModel" = ${model} WHERE id = ${id}`;
  }
}

/** 一组（≤ 一批）分块向量化并落库；失败只告警并返回 false */
export async function embedChunks(config: EmbeddingConfig, rows: { id: string; text: string }[]): Promise<boolean> {
  if (!rows.length) return true;
  try {
    const vectors = await embedWith(config, rows.map((r) => r.text));
    await storeEmbeddings(rows.map((r, i) => ({ id: r.id, vector: vectors[i] })), config.model);
    return true;
  } catch (e) {
    console.warn(`[kb] 知识分块向量化失败（${rows.length} 块按关键词检索）：`, e instanceof Error ? e.message : e);
    return false;
  }
}

/** 条目分块重建后向量化其全部分块；未配置 embedding 模型时不做任何事 */
export async function embedItemChunks(itemId: string): Promise<void> {
  const config = await loadEmbeddingConfig();
  if (!config) return;
  const rows = await prisma.knowledgeChunk.findMany({ where: { itemId }, select: { id: true, text: true }, orderBy: { seq: 'asc' } });
  for (let i = 0; i < rows.length; i += EMBEDDING_BATCH) await embedChunks(config, rows.slice(i, i + EMBEDDING_BATCH));
}

/** 进程内一次回填：为尚无向量、或向量由其它模型生成的分块重新向量化（已配置 embedding 模型时）；返回向量化 / 失败块数 */
export async function backfillChunkEmbeddings(): Promise<{ embedded: number; failed: number }> {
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
    if (await embedChunks(config, batch)) embedded += batch.length;
    else failed += batch.length;
  }
  return { embedded, failed };
}

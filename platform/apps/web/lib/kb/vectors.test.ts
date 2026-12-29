import { beforeEach, describe, expect, it, vi } from 'vitest';

// 知识分块向量化：回填只处理缺向量 / 模型已变更的分块，按批向量化后经原生 SQL 写入；失败只告警；覆盖状态与「回填 + 重跑检索回归」
const { chunkFindMany, chunkCount, executeRaw } = vi.hoisted(() => ({ chunkFindMany: vi.fn(), chunkCount: vi.fn(), executeRaw: vi.fn() }));
vi.mock('@digintel/db', () => ({ prisma: { knowledgeChunk: { findMany: chunkFindMany, count: chunkCount }, $executeRaw: executeRaw }, Prisma: {} }));
const { loadEmbeddingConfig, embedWith } = vi.hoisted(() => ({ loadEmbeddingConfig: vi.fn(), embedWith: vi.fn() }));
vi.mock('@/lib/llm/embeddings', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/llm/embeddings')>()), loadEmbeddingConfig, embedWith }));
const { rerunRetrievalEval } = vi.hoisted(() => ({ rerunRetrievalEval: vi.fn() }));
vi.mock('@/lib/evals', () => ({ rerunRetrievalEval }));

import { backfillAndReevaluate, backfillChunkEmbeddings, embeddingCoverage, embeddingStatus, embedItemChunks } from './vectors';

const config = { model: 'emb-1', baseUrl: 'https://emb.example.com/v1', apiKey: 'k' };
const row = (id: string) => ({ id, text: `${id} 的正文` });

beforeEach(() => {
  chunkFindMany.mockReset();
  chunkCount.mockReset();
  executeRaw.mockReset();
  executeRaw.mockResolvedValue(1);
  loadEmbeddingConfig.mockReset();
  embedWith.mockReset();
  rerunRetrievalEval.mockReset();
});

describe('backfillChunkEmbeddings', () => {
  it('未配置 embedding 模型 → 不查库、不调用网关', async () => {
    loadEmbeddingConfig.mockResolvedValue(null);
    expect(await backfillChunkEmbeddings()).toEqual({ embedded: 0, failed: 0 });
    expect(chunkFindMany).not.toHaveBeenCalled();
    expect(embedWith).not.toHaveBeenCalled();
  });

  it('只取缺向量或模型不一致的分块：按批向量化并逐块写入向量与模型名', async () => {
    loadEmbeddingConfig.mockResolvedValue(config);
    chunkFindMany.mockResolvedValue([row('c1'), row('c2')]);
    embedWith.mockResolvedValue([
      [0.1, 0.2],
      [0.3, 0.4],
    ]);
    expect(await backfillChunkEmbeddings()).toEqual({ embedded: 2, failed: 0 });
    expect(chunkFindMany.mock.calls[0][0].where).toEqual({ OR: [{ embeddingModel: null }, { embeddingModel: { not: 'emb-1' } }] });
    expect(embedWith).toHaveBeenCalledWith(config, ['c1 的正文', 'c2 的正文']);
    expect(executeRaw).toHaveBeenCalledTimes(2);
    const [sql, ...params] = executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    expect(sql.join('?')).toContain('UPDATE "KnowledgeChunk" SET embedding = ?::vector, "embeddingModel" = ? WHERE id = ?');
    expect(params).toEqual(['[0.1,0.2]', 'emb-1', 'c1']);
  });

  it('网关失败 → 该批计为失败、不写入、不抛出', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      loadEmbeddingConfig.mockResolvedValue(config);
      chunkFindMany.mockResolvedValue([row('c1')]);
      embedWith.mockRejectedValue(new Error('embeddings 返回 503'));
      expect(await backfillChunkEmbeddings()).toEqual({ embedded: 0, failed: 1 });
      expect(executeRaw).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('embedItemChunks', () => {
  it('按条目取全部分块（seq 升序）向量化；无分块时不调用网关', async () => {
    loadEmbeddingConfig.mockResolvedValue(config);
    chunkFindMany.mockResolvedValue([]);
    await embedItemChunks('item-1');
    expect(chunkFindMany).toHaveBeenCalledWith({ where: { itemId: 'item-1' }, select: { id: true, text: true }, orderBy: { seq: 'asc' } });
    expect(embedWith).not.toHaveBeenCalled();
  });
});

describe('embeddingCoverage / embeddingStatus', () => {
  it('纯函数：未配置 → 全部为 0；已配置 → 缺失数 = 总数 − 已向量化数', () => {
    expect(embeddingCoverage(null, 5, 10)).toEqual({ configured: false, model: null, embedded: 0, total: 0, pending: 0 });
    expect(embeddingCoverage(config, 3, 10)).toEqual({ configured: true, model: 'emb-1', embedded: 3, total: 10, pending: 7 });
  });

  it('未配置 embedding 模型 → 不查库', async () => {
    loadEmbeddingConfig.mockResolvedValue(null);
    expect(await embeddingStatus()).toEqual({ configured: false, model: null, embedded: 0, total: 0, pending: 0 });
    expect(chunkCount).not.toHaveBeenCalled();
  });

  it('已配置 → 总块数 + 当前模型已向量化块数（向量由其它模型生成的分块计入缺失）', async () => {
    loadEmbeddingConfig.mockResolvedValue(config);
    chunkCount.mockResolvedValueOnce(10).mockResolvedValueOnce(4);
    expect(await embeddingStatus()).toEqual({ configured: true, model: 'emb-1', embedded: 4, total: 10, pending: 6 });
    expect(chunkCount.mock.calls[0][0]).toBeUndefined();
    expect(chunkCount.mock.calls[1][0]).toEqual({ where: { embeddingModel: 'emb-1' } });
  });
});

describe('backfillAndReevaluate', () => {
  it('有新向量落库 → 强制重跑检索回归（knowledgeChanged = true）并带回运行结果', async () => {
    loadEmbeddingConfig.mockResolvedValue(config);
    chunkFindMany.mockResolvedValue([row('c1')]);
    embedWith.mockResolvedValue([[0.1, 0.2]]);
    rerunRetrievalEval.mockResolvedValue({ status: 'done', run: { passed: 3, failed: 0 } });
    expect(await backfillAndReevaluate()).toEqual({ embedded: 1, failed: 0, eval: { status: 'done', run: { passed: 3, failed: 0 } } });
    expect(rerunRetrievalEval).toHaveBeenCalledWith({ knowledgeChanged: true });
  });

  it('无新向量（未配置 / 已全部向量化 / 全部失败）→ 仅在最近一次运行已过期时重跑（knowledgeChanged = false）', async () => {
    loadEmbeddingConfig.mockResolvedValue(null);
    rerunRetrievalEval.mockResolvedValue({ status: 'unchanged' });
    expect(await backfillAndReevaluate()).toEqual({ embedded: 0, failed: 0, eval: { status: 'unchanged' } });
    expect(rerunRetrievalEval).toHaveBeenCalledWith({ knowledgeChanged: false });

    loadEmbeddingConfig.mockResolvedValue(config);
    chunkFindMany.mockResolvedValue([row('c1')]);
    embedWith.mockRejectedValue(new Error('503'));
    rerunRetrievalEval.mockResolvedValue({ status: 'error', error: 'db down' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(await backfillAndReevaluate()).toEqual({ embedded: 0, failed: 1, eval: { status: 'error', error: 'db down' } });
    } finally {
      warn.mockRestore();
    }
    expect(rerunRetrievalEval).toHaveBeenLastCalledWith({ knowledgeChanged: false });
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

// 知识分块向量化：回填只处理缺向量 / 模型已变更的分块，按批向量化后经原生 SQL 写入；失败只告警；传入操作用户时记录向量化用量；覆盖状态与「回填 + 重跑检索回归」
const { chunkFindMany, chunkCount, executeRaw, usageCreate } = vi.hoisted(() => ({ chunkFindMany: vi.fn(), chunkCount: vi.fn(), executeRaw: vi.fn(), usageCreate: vi.fn() }));
vi.mock('@digintel/db', () => ({ prisma: { knowledgeChunk: { findMany: chunkFindMany, count: chunkCount }, usageRecord: { create: usageCreate }, $executeRaw: executeRaw }, Prisma: {} }));
const { loadEmbeddingConfig, embedWithUsage } = vi.hoisted(() => ({ loadEmbeddingConfig: vi.fn(), embedWithUsage: vi.fn() }));
vi.mock('@/lib/llm/embeddings', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/llm/embeddings')>()), loadEmbeddingConfig, embedWithUsage }));
const { getSettings } = vi.hoisted(() => ({ getSettings: vi.fn() }));
vi.mock('@/lib/settings', () => ({ getSettings }));
const { rerunRetrievalEval } = vi.hoisted(() => ({ rerunRetrievalEval: vi.fn() }));
vi.mock('@/lib/evals', () => ({ rerunRetrievalEval }));

import { backfillAndReevaluate, backfillChunkEmbeddings, embeddingCoverage, embeddingStatus, embedItemChunks, recordEmbeddingUsage } from './vectors';

const config = { model: 'emb-1', baseUrl: 'https://emb.example.com/v1', apiKey: 'k' };
const row = (id: string) => ({ id, text: `${id} 的正文` });
/** 网关返回 n 条向量、每条 10 个输入 token */
const embedded = (n: number) => ({ vectors: Array.from({ length: n }, () => [0.1, 0.2]), promptTokens: n * 10 });

beforeEach(() => {
  chunkFindMany.mockReset();
  chunkCount.mockReset();
  executeRaw.mockReset();
  executeRaw.mockResolvedValue(1);
  usageCreate.mockReset();
  usageCreate.mockResolvedValue({});
  loadEmbeddingConfig.mockReset();
  embedWithUsage.mockReset();
  getSettings.mockReset();
  getSettings.mockResolvedValue({ llm: { provider: 'openai', prices: {} } });
  rerunRetrievalEval.mockReset();
});

describe('backfillChunkEmbeddings', () => {
  it('未配置 embedding 模型 → 不查库、不调用网关', async () => {
    loadEmbeddingConfig.mockResolvedValue(null);
    expect(await backfillChunkEmbeddings()).toEqual({ embedded: 0, failed: 0 });
    expect(chunkFindMany).not.toHaveBeenCalled();
    expect(embedWithUsage).not.toHaveBeenCalled();
  });

  it('只取缺向量或模型不一致的分块：按批向量化并逐块写入向量与模型名；未传操作用户时不记录用量', async () => {
    loadEmbeddingConfig.mockResolvedValue(config);
    chunkFindMany.mockResolvedValue([row('c1'), row('c2')]);
    embedWithUsage.mockResolvedValue(embedded(2));
    expect(await backfillChunkEmbeddings()).toEqual({ embedded: 2, failed: 0 });
    expect(chunkFindMany.mock.calls[0][0].where).toEqual({ OR: [{ embeddingModel: null }, { embeddingModel: { not: 'emb-1' } }] });
    expect(embedWithUsage).toHaveBeenCalledWith(config, ['c1 的正文', 'c2 的正文']);
    expect(executeRaw).toHaveBeenCalledTimes(2);
    const [sql, ...params] = executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    expect(sql.join('?')).toContain('UPDATE "KnowledgeChunk" SET embedding = ?::vector, "embeddingModel" = ? WHERE id = ?');
    expect(params).toEqual(['[0.1,0.2]', 'emb-1', 'c1']);
    expect(usageCreate).not.toHaveBeenCalled();
    expect(getSettings).not.toHaveBeenCalled();
  });

  it('传入操作用户 → 每批记一条 purpose = embedding 的用量（模型 = embedding 模型，只有输入 token，成本按单价 / 未收录为 null）', async () => {
    loadEmbeddingConfig.mockResolvedValue(config);
    chunkFindMany.mockResolvedValue([row('c1'), row('c2')]);
    embedWithUsage.mockResolvedValue(embedded(2));
    expect(await backfillChunkEmbeddings('u1')).toEqual({ embedded: 2, failed: 0 });
    expect(usageCreate).toHaveBeenCalledTimes(1);
    const data = usageCreate.mock.calls[0][0].data as Record<string, unknown>;
    expect(data).toMatchObject({ userId: 'u1', purpose: 'embedding', provider: 'openai', model: 'emb-1', promptTokens: 20, completionTokens: 0, cost: null });
    expect(typeof data.latencyMs).toBe('number');
    // 单价：环境变量覆盖 → 成本 = 20 × 2 / 1e6
    process.env.LLM_PRICE_PROMPT_PER_MTOK = '2';
    try {
      getSettings.mockResolvedValue({ llm: { provider: 'openai', prices: {} } });
      await recordEmbeddingUsage(config, 20, 5, 'u1');
      expect((usageCreate.mock.calls[1][0].data as Record<string, unknown>).cost).toBe(0.00004);
    } finally {
      delete process.env.LLM_PRICE_PROMPT_PER_MTOK;
    }
  });

  it('用量记录失败只告警，不影响已落库的向量', async () => {
    loadEmbeddingConfig.mockResolvedValue(config);
    chunkFindMany.mockResolvedValue([row('c1')]);
    embedWithUsage.mockResolvedValue(embedded(1));
    usageCreate.mockRejectedValue(new Error('db down'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(await backfillChunkEmbeddings('u1')).toEqual({ embedded: 1, failed: 0 });
      expect(executeRaw).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('网关失败 → 该批计为失败、不写入、不抛出', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      loadEmbeddingConfig.mockResolvedValue(config);
      chunkFindMany.mockResolvedValue([row('c1')]);
      embedWithUsage.mockRejectedValue(new Error('embeddings 返回 503'));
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
    expect(embedWithUsage).not.toHaveBeenCalled();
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
    embedWithUsage.mockResolvedValue(embedded(1));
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
    embedWithUsage.mockRejectedValue(new Error('503'));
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

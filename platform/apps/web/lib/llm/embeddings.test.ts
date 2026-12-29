import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Embeddings 客户端：独立网关 / 密钥缺省复用对话模型配置；OpenAI 兼容 /embeddings 分批调用与响应校验（fetch 通过 mock 模拟）
const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock('@digintel/db', () => ({ prisma: { appSetting: { findMany } }, Prisma: {} }));

import { invalidateSettings } from '@/lib/settings';
import { EMBEDDING_BATCH, embedTexts, embedWith, embedWithUsage, loadEmbeddingConfig, toVectorLiteral } from './embeddings';

beforeEach(() => {
  invalidateSettings();
  findMany.mockReset();
  findMany.mockResolvedValue([]);
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const embeddingResponse = (n: number) => ({
  ok: true,
  json: async () => ({ data: Array.from({ length: n }, (_, i) => ({ embedding: [i, 0.5] })) }),
});

/** 合法的模型网关配置组（prices / maxContextChars 为必填） */
const llmRow = (extra: Record<string, unknown>) => [{ key: 'llm', value: { provider: 'openai', model: 'm', baseUrl: 'https://gw.example.com/v1', apiKey: 'sk-main', maxContextChars: 60000, prices: {}, ...extra } }];

describe('loadEmbeddingConfig', () => {
  it('未配置模型 → null；独立地址 / 密钥留空时复用对话模型网关；填写时优先使用', async () => {
    expect(await loadEmbeddingConfig()).toBeNull();
    findMany.mockResolvedValue(llmRow({ embeddingModel: 'emb-1' }));
    invalidateSettings();
    expect(await loadEmbeddingConfig()).toEqual({ model: 'emb-1', baseUrl: 'https://gw.example.com/v1', apiKey: 'sk-main' });
    invalidateSettings();
    findMany.mockResolvedValue(llmRow({ embeddingModel: 'emb-1', embeddingBaseUrl: 'https://emb.example.com/v1', embeddingApiKey: 'sk-emb' }));
    expect(await loadEmbeddingConfig()).toEqual({ model: 'emb-1', baseUrl: 'https://emb.example.com/v1', apiKey: 'sk-emb' });
  });
});

describe('toVectorLiteral', () => {
  it('输出 pgvector 字面量；空向量 / 非有限数值抛错', () => {
    expect(toVectorLiteral([0.1, -0.25, 1])).toBe('[0.1,-0.25,1]');
    expect(() => toVectorLiteral([])).toThrow();
    expect(() => toVectorLiteral([Number.NaN])).toThrow();
  });
});

describe('embedWith / embedTexts', () => {
  it('按 EMBEDDING_BATCH 分批请求 OpenAI 兼容接口，按顺序返回向量', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { model: string; input: string[] };
      expect(body.model).toBe('emb-1');
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer sk-emb');
      return embeddingResponse(body.input.length) as unknown as Response;
    });
    const texts = Array.from({ length: EMBEDDING_BATCH + 2 }, (_, i) => `t${i}`);
    const out = await embedWith({ model: 'emb-1', baseUrl: 'https://emb.example.com/v1', apiKey: 'sk-emb' }, texts);
    expect(out).toHaveLength(EMBEDDING_BATCH + 2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://emb.example.com/v1/embeddings');
  });

  it('网关报错 / 向量条数不符 / 缺少向量 → 抛错（由调用方降级）', async () => {
    const config = { model: 'emb-1', baseUrl: 'https://emb.example.com/v1', apiKey: 'k' };
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 500, text: async () => 'boom' } as unknown as Response);
    await expect(embedWith(config, ['a'])).rejects.toThrow('embeddings 返回 500');
    vi.mocked(fetch).mockResolvedValueOnce(embeddingResponse(0) as unknown as Response);
    await expect(embedWith(config, ['a'])).rejects.toThrow('预期 1 条');
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => ({ data: [{}] }) } as unknown as Response);
    await expect(embedWith(config, ['a'])).rejects.toThrow('缺少向量');
  });

  it('embedWithUsage：汇总各批 usage.prompt_tokens（网关未返回 usage 按 0）；embedWith 只取向量', async () => {
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      const input = (JSON.parse(String(init?.body)) as { input: string[] }).input;
      return { ok: true, json: async () => ({ data: input.map(() => ({ embedding: [1, 2] })), usage: { prompt_tokens: input.length * 7 } }) } as unknown as Response;
    });
    const texts = Array.from({ length: EMBEDDING_BATCH + 2 }, (_, i) => `t${i}`);
    const r = await embedWithUsage({ model: 'emb-1', baseUrl: 'https://emb.example.com/v1', apiKey: 'k' }, texts);
    expect(r.vectors).toHaveLength(EMBEDDING_BATCH + 2);
    expect(r.promptTokens).toBe((EMBEDDING_BATCH + 2) * 7);
    vi.mocked(fetch).mockReset();
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ data: [{ embedding: [0, 0.5] }] }) } as unknown as Response);
    expect(await embedWithUsage({ model: 'emb-1', baseUrl: 'https://emb.example.com/v1', apiKey: 'k' }, ['a'])).toEqual({ vectors: [[0, 0.5]], promptTokens: 0 });
    expect(await embedWith({ model: 'emb-1', baseUrl: 'https://emb.example.com/v1', apiKey: 'k' }, ['a'])).toEqual([[0, 0.5]]);
  });

  it('embedTexts：未配置 → null 且不发请求；空输入 → null', async () => {
    expect(await embedTexts(['a'])).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    findMany.mockResolvedValue(llmRow({ embeddingModel: 'emb-1' }));
    invalidateSettings();
    expect(await embedTexts([])).toBeNull();
    vi.mocked(fetch).mockResolvedValueOnce(embeddingResponse(1) as unknown as Response);
    expect(await embedTexts(['a'])).toEqual([[0, 0.5]]);
  });
});

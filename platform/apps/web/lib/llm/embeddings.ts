// Embeddings：OpenAI 兼容 /embeddings（embeddingModel 留空 → 未配置，调用方降级为关键词检索）
// 网关地址 / 密钥优先取 embeddingBaseUrl / embeddingApiKey，留空复用对话模型的 baseUrl / apiKey
import { getSettings } from '@/lib/settings';

export interface EmbeddingConfig {
  model: string;
  baseUrl: string;
  apiKey: string;
}

/** 每次 /embeddings 请求携带的文本数 */
export const EMBEDDING_BATCH = 16;

/** 已配置 embedding 模型时返回调用配置（地址 / 密钥缺省复用对话模型网关），否则 null */
export async function loadEmbeddingConfig(): Promise<EmbeddingConfig | null> {
  const { embeddingModel, baseUrl, apiKey, embeddingBaseUrl, embeddingApiKey } = (await getSettings()).llm;
  if (!embeddingModel) return null;
  return { model: embeddingModel, baseUrl: embeddingBaseUrl || baseUrl, apiKey: embeddingApiKey || apiKey };
}

/** 向量 → pgvector 字面量（'[0.1,0.2]'）；非法数值视为失败 */
export function toVectorLiteral(vector: number[]): string {
  if (!vector.length || vector.some((v) => !Number.isFinite(v))) throw new Error('embedding 含非法数值');
  return `[${vector.join(',')}]`;
}

export interface EmbeddingResult {
  vectors: number[][];
  /** 全部批次 usage.prompt_tokens 之和（网关未返回 usage 时为 0），用于记录用量 / 成本 */
  promptTokens: number;
}

/** 按配置批量向量化（每批 16 条），同时汇总网关返回的输入 token 数；网关异常时抛出，由调用方决定是否降级 */
export async function embedWithUsage(config: EmbeddingConfig, texts: string[], signal?: AbortSignal): Promise<EmbeddingResult> {
  const out: number[][] = [];
  let promptTokens = 0;
  for (let i = 0; i < texts.length; i += EMBEDDING_BATCH) {
    const batch = texts.slice(i, i + EMBEDDING_BATCH);
    const res = await fetch(`${config.baseUrl}/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({ model: config.model, input: batch }),
      signal,
    });
    if (!res.ok) throw new Error(`embeddings 返回 ${res.status}：${(await res.text().catch(() => '')).slice(0, 200)}`);
    const body = (await res.json()) as { data?: { embedding?: number[] }[]; usage?: { prompt_tokens?: number } };
    const data = body.data ?? [];
    if (data.length !== batch.length) throw new Error(`embeddings 返回 ${data.length} 条向量，预期 ${batch.length} 条`);
    for (let j = 0; j < batch.length; j++) {
      const vec = data[j]?.embedding;
      if (!Array.isArray(vec) || !vec.length) throw new Error('embeddings 响应缺少向量');
      out.push(vec);
    }
    promptTokens += body.usage?.prompt_tokens ?? 0;
  }
  return { vectors: out, promptTokens };
}

/** 按配置批量向量化（每批 16 条）；网关异常时抛出，由调用方决定是否降级 */
export async function embedWith(config: EmbeddingConfig, texts: string[], signal?: AbortSignal): Promise<number[][]> {
  return (await embedWithUsage(config, texts, signal)).vectors;
}

/** 批量向量化；未配置时返回 null（由调用方降级为关键词检索） */
export async function embedTexts(texts: string[], signal?: AbortSignal): Promise<number[][] | null> {
  const config = await loadEmbeddingConfig();
  if (!config || !texts.length) return null;
  return embedWith(config, texts, signal);
}

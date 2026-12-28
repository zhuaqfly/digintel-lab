// Embeddings：OpenAI 兼容 /embeddings（embeddingModel 留空 → 未配置，调用方降级为关键词检索）
import { getSettings } from '@/lib/settings';

export interface EmbeddingConfig {
  model: string;
  baseUrl: string;
  apiKey: string;
}

const BATCH = 16;

export async function loadEmbeddingConfig(): Promise<EmbeddingConfig | null> {
  const { embeddingModel, baseUrl, apiKey } = (await getSettings()).llm;
  if (!embeddingModel) return null;
  return { model: embeddingModel, baseUrl, apiKey };
}

/** 批量向量化；未配置或网关不支持时返回 null（由调用方降级） */
export async function embedTexts(texts: string[], signal?: AbortSignal): Promise<number[][] | null> {
  const config = await loadEmbeddingConfig();
  if (!config || !texts.length) return null;
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    const batch = texts.slice(i, i + BATCH);
    const res = await fetch(`${config.baseUrl}/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({ model: config.model, input: batch }),
      signal,
    });
    if (!res.ok) throw new Error(`embeddings 返回 ${res.status}：${(await res.text().catch(() => '')).slice(0, 200)}`);
    const data = ((await res.json()) as { data?: { embedding?: number[] }[] }).data ?? [];
    for (let j = 0; j < batch.length; j++) {
      const vec = data[j]?.embedding;
      if (!Array.isArray(vec) || !vec.length) throw new Error('embeddings 响应缺少向量');
      out.push(vec);
    }
  }
  return out;
}

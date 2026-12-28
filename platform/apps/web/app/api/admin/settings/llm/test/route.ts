// 模型网关连接测试（仅管理员）：mock 直接通过；否则请求 {baseUrl}/models（10s 超时）
import { ApiError, handle, json, readJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { getSettings } from '@/lib/settings';

const TIMEOUT_MS = 10_000;

export const POST = handle(async (req) => {
  await requireAdmin();
  const body = (await readJson(req)) as { baseUrl?: unknown; apiKey?: unknown; provider?: unknown };
  const current = (await getSettings()).llm;
  const baseUrl = typeof body.baseUrl === 'string' && body.baseUrl.trim() ? body.baseUrl.trim().replace(/\/+$/, '') : current.baseUrl;
  const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : current.apiKey;
  const provider = body.provider === 'mock' || current.provider === 'mock' ? 'mock' : current.provider;

  if (provider === 'mock') return json({ ok: true, status: 200, latencyMs: 0, message: '当前为 mock 供应商，无需连接外部网关' });
  if (!baseUrl || !apiKey) throw new ApiError(422, 'LLM_NOT_CONFIGURED', '请先填写 Base URL 与 API Key');

  const started = Date.now();
  try {
    const res = await fetch(`${baseUrl}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return json({ ok: res.ok, status: res.status, latencyMs: Date.now() - started, message: res.ok ? '连接成功' : `网关返回 HTTP ${res.status}` });
  } catch (err) {
    return json({ ok: false, status: 0, latencyMs: Date.now() - started, message: err instanceof Error ? err.message : '连接失败' });
  }
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { isTransientLlmError, streamChat, type LlmConfig } from './providers';

const sse = (text: string) =>
  new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
const status = (code: number) => new Response(`err ${code}`, { status: code });

/** 按请求中的模型名返回响应的 fetch 替身，并记录调用过的模型序列 */
function mockFetch(byModel: Record<string, () => Response>) {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const model = (JSON.parse(String(init.body)) as { model: string }).model;
    calls.push(model);
    return byModel[model]?.() ?? status(404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

const config: LlmConfig = { provider: 'openai', model: 'primary', baseUrl: 'https://gw.example/v1', apiKey: 'k', maxContextChars: 1000, maxOutputTokens: 100, fallbackModels: ['backup'] };
const messages = [{ role: 'user' as const, content: 'hi' }];

afterEach(() => vi.unstubAllGlobals());

describe('isTransientLlmError', () => {
  it('网关断连、限流、5xx 与偶发的模型不存在视为瞬时故障', () => {
    expect(isTransientLlmError(new Error('fetch failed'))).toBe(true);
    expect(isTransientLlmError(new Error('模型服务返回 429：rate limited'))).toBe(true);
    expect(isTransientLlmError(new Error('模型服务返回 503'))).toBe(true);
    expect(isTransientLlmError(new Error('模型服务返回 404：The requested model does not exist'))).toBe(true);
  });

  it('配置错误与用户取消不重试', () => {
    expect(isTransientLlmError(new Error('模型服务返回 401：invalid api key'))).toBe(false);
    expect(isTransientLlmError(new Error('模型服务返回 400：messages invalid'))).toBe(false);
    expect(isTransientLlmError(new Error('请求已取消'))).toBe(false);
    expect(isTransientLlmError('fetch failed')).toBe(false);
  });
});

describe('streamChat 备用模型切换', () => {
  it('主模型瞬时故障：重试一次仍失败则切换备用模型；全部失败抛出最后一个错误', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const calls = mockFetch({ primary: () => status(503), backup: () => sse('来自备用模型') });
      const r = await streamChat(config, messages, new AbortController().signal);
      expect(r.text).toBe('来自备用模型');
      expect(calls).toEqual(['primary', 'primary', 'backup']);

      mockFetch({ primary: () => status(429), backup: () => status(500) });
      await expect(streamChat(config, messages, new AbortController().signal)).rejects.toThrow('模型服务返回 500');
    } finally {
      warn.mockRestore();
    }
  }, 15000);

  it('主模型重试成功、或故障不属于瞬时故障时不切换备用模型；已推送内容后出错也不切换', async () => {
    const calls = mockFetch({ primary: () => (calls.length === 1 ? status(503) : sse('ok')) });
    expect((await streamChat(config, messages, new AbortController().signal)).text).toBe('ok');
    expect(calls).toEqual(['primary', 'primary']);

    mockFetch({ primary: () => status(401) });
    await expect(streamChat(config, messages, new AbortController().signal)).rejects.toThrow('401');

    // 先推送一段内容再断流（第二次拉取时出错，确保首块已送达）：切换会导致回复重复，直接抛出
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (pulls++ === 0) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: '部分' } }] })}\n\n`));
        else c.error(new Error('terminated'));
      },
    });
    const partial = mockFetch({ primary: () => new Response(body) });
    await expect(streamChat(config, messages, new AbortController().signal)).rejects.toThrow('terminated');
    expect(partial).toEqual(['primary']);
  }, 15000);
});

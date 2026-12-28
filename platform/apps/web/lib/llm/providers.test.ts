import { describe, expect, it } from 'vitest';
import { isTransientLlmError } from './providers';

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

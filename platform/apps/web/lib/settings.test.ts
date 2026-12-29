import { afterEach, describe, expect, it, vi } from 'vitest';

// 运行时配置：默认值 / 合并 / 脱敏 / 校验 / 缓存与回退（数据库通过 mock 模拟）
const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock('@digintel/db', () => ({ prisma: { appSetting: { findMany } }, Prisma: {} }));

import { ApiError } from '@/lib/api';
import { envDefaults, getSettings, invalidateSettings, llmConfigFrom, maskSecret, mergeSettings, parseSettingGroup, settingAuditDetail } from './settings';

function catchError(fn: () => unknown): ApiError {
  try {
    fn();
  } catch (e) {
    return e as ApiError;
  }
  throw new Error('expected function to throw');
}

afterEach(() => {
  vi.unstubAllEnvs();
  findMany.mockReset();
  invalidateSettings();
});

describe('envDefaults', () => {
  it('读取 .env 并规范化：供应商小写比对、Base URL 去尾斜杠、非法数字回退默认', () => {
    vi.stubEnv('LLM_PROVIDER', 'MOCK');
    vi.stubEnv('LLM_BASE_URL', 'https://api.example.com/v1/');
    vi.stubEnv('LLM_MODEL', 'gpt-x');
    vi.stubEnv('LLM_MAX_CONTEXT_CHARS', 'abc');
    vi.stubEnv('EVAL_GATE_MIN_SCORE', '4');
    vi.stubEnv('KB_TOP_K', '8');
    vi.stubEnv('LLM_FALLBACK_MODELS', 'b-model, c-model,,');
    vi.stubEnv('KB_VECTOR_WEIGHT', '0.7');
    const d = envDefaults();
    expect(d.llm).toMatchObject({ provider: 'mock', baseUrl: 'https://api.example.com/v1', model: 'gpt-x', maxContextChars: 60000, fallbackModels: ['b-model', 'c-model'], embeddingBaseUrl: '', embeddingApiKey: '' });
    expect(d.gates).toEqual({ minScore: 4, maxFailed: 0 });
    expect(d.knowledge).toEqual({ topK: 8, vectorWeight: 0.7, kindWeights: { methodology: 1.1, case: 1, benchmark: 1.1, industry: 0.95, document: 1 }, redactEnabled: true, redactPatterns: [], synonyms: [] });

    vi.stubEnv('LLM_PROVIDER', 'openai');
    vi.stubEnv('LLM_EMBEDDING_BASE_URL', 'https://emb.example.com/v1/');
    expect(envDefaults().llm).toMatchObject({ provider: 'openai', embeddingBaseUrl: 'https://emb.example.com/v1' });
  });
});

describe('mergeSettings', () => {
  it('合法组整体覆盖默认值；非法组 / 空值忽略', () => {
    const defaults = envDefaults();
    const merged = mergeSettings({ gates: { minScore: 4.5, maxFailed: 2 }, orchestration: { maxStepAttempts: 99 }, llm: null }, defaults);
    expect(merged.gates).toEqual({ minScore: 4.5, maxFailed: 2 });
    expect(merged.orchestration).toEqual(defaults.orchestration);
    expect(merged.llm).toEqual(defaults.llm);
    expect(merged.knowledge).toEqual(defaults.knowledge);
    expect(mergeSettings(undefined, defaults)).toEqual(defaults);
  });
});

describe('maskSecret / settingAuditDetail', () => {
  it('密钥只显示首尾少量字符，短密钥全部隐藏', () => {
    expect(maskSecret('')).toBe('');
    expect(maskSecret('short')).toBe('••••••');
    expect(maskSecret('sk-1234567890abcdef')).toBe('sk-••••ef');
  });

  it('审计明细不包含密钥明文（对话密钥与 Embedding 密钥均脱敏）', () => {
    const detail = settingAuditDetail('llm', { provider: 'mock', model: 'm', baseUrl: '', apiKey: 'sk-secret-value', embeddingApiKey: 'emb-secret-value', maxContextChars: 60000, embeddingModel: '', prices: {} });
    expect(detail.apiKey).toBe('******');
    expect(detail.embeddingApiKey).toBe('******');
    expect(JSON.stringify(detail)).not.toContain('secret');
    expect(settingAuditDetail('gates', { minScore: 1, maxFailed: 0 })).toEqual({ minScore: 1, maxFailed: 0 });
  });
});

describe('llmConfigFrom', () => {
  it('mock 无密钥可用；真实供应商无密钥 → 503 LLM_NOT_CONFIGURED', () => {
    const s = envDefaults();
    expect(llmConfigFrom({ ...s, llm: { ...s.llm, provider: 'mock', apiKey: '' } })).toMatchObject({ provider: 'mock' });
    const real = { ...s, llm: { ...s.llm, provider: 'openai' as const, apiKey: '' } };
    expect(catchError(() => llmConfigFrom(real))).toMatchObject({ status: 503, code: 'LLM_NOT_CONFIGURED' });
    expect(llmConfigFrom({ ...real, llm: { ...real.llm, apiKey: 'k' } }).apiKey).toBe('k');
    expect(llmConfigFrom({ ...real, llm: { ...real.llm, apiKey: 'k', fallbackModels: ['b'] } }).fallbackModels).toEqual(['b']);
  });
});

describe('parseSettingGroup', () => {
  it('合法值通过；越界 / 缺字段 → 422 VALIDATION', () => {
    const kbDefaults = { topK: 10, vectorWeight: 0.5, kindWeights: { methodology: 1.1, case: 1, benchmark: 1.1, industry: 0.95, document: 1 }, redactEnabled: true, redactPatterns: [], synonyms: [] };
    expect(parseSettingGroup('knowledge', { topK: 10 })).toEqual(kbDefaults);
    expect(catchError(() => parseSettingGroup('knowledge', { topK: 0 }))).toMatchObject({ status: 422, code: 'VALIDATION' });
    expect(parseSettingGroup('knowledge', { topK: 6, vectorWeight: 1 }).vectorWeight).toBe(1);
    expect(catchError(() => parseSettingGroup('knowledge', { topK: 6, vectorWeight: 1.2 })).status).toBe(422);
    expect(parseSettingGroup('knowledge', { topK: 6, redactEnabled: false, redactPatterns: ['PRJ-\\d{4}'] }).redactPatterns).toEqual(['PRJ-\\d{4}']);
    expect(catchError(() => parseSettingGroup('knowledge', { topK: 6, redactPatterns: ['('] })).status).toBe(422);
    // 条目类型权重：部分覆盖时其余取缺省；越界 → 422
    expect(parseSettingGroup('knowledge', { topK: 6, kindWeights: { case: 1.5 } }).kindWeights).toEqual({ ...kbDefaults.kindWeights, case: 1.5 });
    expect(catchError(() => parseSettingGroup('knowledge', { topK: 6, kindWeights: { case: 0 } })).status).toBe(422);
    // 同义词：中英文冒号均可；缺冒号 / 缺标准词 / 缺同义词 → 422
    expect(parseSettingGroup('knowledge', { topK: 6, synonyms: ['覆盖率:达标率,合规率', '指标：KPI'] }).synonyms).toEqual(['覆盖率:达标率,合规率', '指标：KPI']);
    for (const bad of ['覆盖率', ':达标率', '覆盖率:']) {
      expect(catchError(() => parseSettingGroup('knowledge', { topK: 6, synonyms: [bad] })).status).toBe(422);
    }
    expect(catchError(() => parseSettingGroup('llm', { model: '' })).status).toBe(422);
    const llm = { ...envDefaults().llm, fallbackModels: ['a', 'b'] };
    expect(parseSettingGroup('llm', llm).fallbackModels).toEqual(['a', 'b']);
    // Embedding 独立网关 / 密钥：缺省为空（表示复用对话模型的 baseUrl / apiKey）
    const llmWithoutEmb = Object.fromEntries(Object.entries(llm).filter(([k]) => k !== 'embeddingBaseUrl' && k !== 'embeddingApiKey'));
    expect(parseSettingGroup('llm', llmWithoutEmb)).toMatchObject({ embeddingBaseUrl: '', embeddingApiKey: '' });
    expect(parseSettingGroup('llm', { ...llm, embeddingBaseUrl: ' https://emb.example.com/v1/ ' }).embeddingBaseUrl).toBe('https://emb.example.com/v1/');
    expect(catchError(() => parseSettingGroup('llm', { ...llm, fallbackModels: ['a', 'b', 'c', 'd'] })).status).toBe(422);
    expect(catchError(() => parseSettingGroup('llm', { ...llm, fallbackModels: [''] })).status).toBe(422);
  });
});

describe('getSettings', () => {
  it('读取 DB 覆盖默认值并在 5s 内缓存；DB 失败回退 .env 且只告警一次', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      vi.stubEnv('EVAL_GATE_MIN_SCORE', '3');
      findMany.mockResolvedValueOnce([{ key: 'gates', value: { minScore: 4, maxFailed: 1 } }]);
      const s = await getSettings();
      expect(s.gates).toEqual({ minScore: 4, maxFailed: 1 });
      expect(s.knowledge).toEqual(envDefaults().knowledge);
      await getSettings();
      expect(findMany).toHaveBeenCalledTimes(1);

      findMany.mockRejectedValueOnce(new Error('db down'));
      invalidateSettings();
      expect(await getSettings()).toEqual(envDefaults());
      invalidateSettings();
      await getSettings();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});

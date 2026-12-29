// 运行时系统配置：DB（AppSetting，按组存储）覆盖 .env 默认值；5s 内存缓存；DB 不可用时回退 .env。
// 组：llm（模型网关）/ gates（评测发布门禁）/ orchestration（编排重试）/ knowledge（知识库检索）
import { z } from 'zod';
import { prisma } from '@digintel/db';
import { ApiError, toJson } from '@/lib/api';
import type { LlmConfig } from './llm/providers';

// ── Schema ───────────────────────────────────────────────────────────────────

const PriceSchema = z.object({
  prompt: z.number().min(0),
  completion: z.number().min(0),
  currency: z.string().max(10).default('CNY'),
});

export const LlmSchema = z.object({
  provider: z.enum(['mock', 'openai']),
  model: z.string().trim().min(1).max(100),
  baseUrl: z.string().trim().max(500),
  apiKey: z.string().max(1000),
  maxContextChars: z.number().int().min(1000).max(4_000_000),
  /** 单次回复的输出上限（token）：控制回复长度与成本，旧配置缺省 1200 */
  maxOutputTokens: z.number().int().min(200).max(32_000).default(1200),
  /** 关闭推理模型的「思考」输出（思考 token 计入输出上限与费用，且会导致正文为空）；网关不支持该参数时自动去掉重试 */
  disableThinking: z.boolean().default(true),
  embeddingModel: z.string().trim().max(100),
  /** Embedding 独立网关地址（留空复用 baseUrl）：向量模型与对话模型不在同一网关时使用 */
  embeddingBaseUrl: z.string().trim().max(500).default(''),
  /** Embedding 独立密钥（留空复用 apiKey）；审计明细脱敏 */
  embeddingApiKey: z.string().max(1000).default(''),
  /** 备用模型（同一网关、同一密钥）：主模型瞬时故障且重试无效时按顺序切换，最多 3 个 */
  fallbackModels: z.array(z.string().trim().min(1).max(100)).max(3).default([]),
  /** 自定义单价（每百万 token），按模型名匹配，优先于内置 PRICES */
  prices: z.record(z.string(), PriceSchema),
});

export const GatesSchema = z.object({
  minScore: z.number().min(0).max(5),
  maxFailed: z.number().int().min(0).max(1000),
});

export const OrchestrationSchema = z.object({
  maxStepAttempts: z.number().int().min(1).max(10),
});

/** 条目类型权重：检索得分乘以条目所属类型的系数（方法论 / 基准偏重，行业资料偏轻） */
export const KindWeightsSchema = z.object({
  methodology: z.number().min(0.1).max(3).default(1.1),
  case: z.number().min(0.1).max(3).default(1),
  benchmark: z.number().min(0.1).max(3).default(1.1),
  industry: z.number().min(0.1).max(3).default(0.95),
  document: z.number().min(0.1).max(3).default(1),
});

export const KnowledgeSchema = z.object({
  topK: z.number().int().min(1).max(50),
  /** 向量混合检索：相似度得分在混合得分中的权重（0–1，0 = 仅关键词；未配置 embedding 模型时始终仅关键词） */
  vectorWeight: z.number().min(0).max(1).default(0.5),
  /** 按条目类型加权（缺省：方法论 1.1 / 案例 1 / 基准 1.1 / 行业 0.95 / 项目资料 1） */
  kindWeights: KindWeightsSchema.default({}),
  /** 资料入库脱敏：遮蔽手机 / 身份证 / 银行卡 / 邮箱；含敏感信息的资料原文仅管理员可下载 */
  redactEnabled: z.boolean().default(true),
  /** 额外脱敏正则（匹配内容整体替换为 [已脱敏]） */
  redactPatterns: z
    .array(z.string().trim().min(1).max(200).refine((s) => {
      try {
        new RegExp(s);
        return true;
      } catch {
        return false;
      }
    }, '非法正则'))
    .max(20)
    .default([]),
  /** 检索同义词（每行「标准词:同义词1,同义词2」）：查询命中标准词时同时检索其同义词（权重 × 0.8） */
  synonyms: z
    .array(
      z.string().trim().min(3).max(200).refine((s) => {
        const i = s.search(/[:：]/);
        return i > 0 && s.slice(i + 1).trim().length > 0;
      }, '格式应为「标准词:同义词1,同义词2」'),
    )
    .max(50)
    .default([]),
});

export const SETTING_SCHEMAS = {
  llm: LlmSchema,
  gates: GatesSchema,
  orchestration: OrchestrationSchema,
  knowledge: KnowledgeSchema,
} as const;

export const SETTING_GROUPS = ['llm', 'gates', 'orchestration', 'knowledge'] as const;
export type SettingGroup = (typeof SETTING_GROUPS)[number];

export type LlmSettings = z.infer<typeof LlmSchema>;
export type AppSettings = {
  llm: LlmSettings;
  gates: z.infer<typeof GatesSchema>;
  orchestration: z.infer<typeof OrchestrationSchema>;
  knowledge: z.infer<typeof KnowledgeSchema>;
};

export type SettingValue<G extends SettingGroup> = AppSettings[G];

// ── 默认值 / 合并 / 脱敏 ──────────────────────────────────────────────────────

const num = (v: string | undefined, fallback: number): number => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : fallback;
};

/** .env 默认值（DB 未配置时生效） */
export function envDefaults(): AppSettings {
  return {
    llm: {
      provider: (process.env.LLM_PROVIDER || 'mock').toLowerCase() === 'mock' ? 'mock' : 'openai',
      model: process.env.LLM_MODEL || 'mock-model',
      baseUrl: (process.env.LLM_BASE_URL || '').replace(/\/+$/, ''),
      apiKey: process.env.LLM_API_KEY || '',
      maxContextChars: num(process.env.LLM_MAX_CONTEXT_CHARS, 60000),
      maxOutputTokens: num(process.env.LLM_MAX_OUTPUT_TOKENS, 1200),
      disableThinking: (process.env.LLM_DISABLE_THINKING || 'true').toLowerCase() !== 'false',
      embeddingModel: (process.env.LLM_EMBEDDING_MODEL || '').trim(),
      embeddingBaseUrl: (process.env.LLM_EMBEDDING_BASE_URL || '').replace(/\/+$/, ''),
      embeddingApiKey: process.env.LLM_EMBEDDING_API_KEY || '',
      fallbackModels: (process.env.LLM_FALLBACK_MODELS || '').split(',').map((s) => s.trim()).filter(Boolean),
      prices: {},
    },
    gates: {
      minScore: num(process.env.EVAL_GATE_MIN_SCORE, 3),
      maxFailed: num(process.env.EVAL_GATE_MAX_FAILED, 0),
    },
    orchestration: {
      maxStepAttempts: num(process.env.ORCH_MAX_STEP_ATTEMPTS, 2),
    },
    knowledge: {
      topK: num(process.env.KB_TOP_K, 6),
      vectorWeight: num(process.env.KB_VECTOR_WEIGHT, 0.5),
      kindWeights: KindWeightsSchema.parse({}),
      redactEnabled: (process.env.KB_REDACT || 'true').toLowerCase() !== 'false',
      redactPatterns: [],
      synonyms: [],
    },
  };
}

/** 合并：DB 中存在且合法的组整体覆盖默认值；非法值忽略（回退默认） */
export function mergeSettings(stored: Partial<Record<SettingGroup, unknown>> | null | undefined, defaults: AppSettings): AppSettings {
  const out: AppSettings = { ...defaults };
  if (!stored) return out;
  for (const group of SETTING_GROUPS) {
    const raw = stored[group];
    if (raw === undefined || raw === null) continue;
    const parsed = SETTING_SCHEMAS[group].safeParse(raw);
    if (parsed.success) (out as Record<SettingGroup, unknown>)[group] = parsed.data;
  }
  return out;
}

/** 密钥脱敏：仅显示首尾少量字符 */
export function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length < 10) return '••••••';
  return `${secret.slice(0, 3)}••••${secret.slice(-2)}`;
}

/** 组装模型调用配置；非 mock 且无密钥 → 503 */
export function llmConfigFrom(settings: AppSettings): LlmConfig {
  const { provider, model, baseUrl, apiKey, maxContextChars, maxOutputTokens, disableThinking, fallbackModels } = settings.llm;
  if (provider !== 'mock' && !apiKey) {
    throw new ApiError(503, 'LLM_NOT_CONFIGURED', `模型供应商为 ${provider} 但未配置 API Key（请在 /admin/settings 或 LLM_API_KEY 中设置）`);
  }
  return { provider, model, baseUrl, apiKey, maxContextChars, maxOutputTokens, disableThinking, fallbackModels };
}

// ── 读取（缓存 + 回退）──────────────────────────────────────────────────────

const CACHE_TTL_MS = 5000;
let cache: { at: number; value: AppSettings } | null = null;
let warned = false;

export function invalidateSettings(): void {
  cache = null;
}

export async function getSettings(): Promise<AppSettings> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  const defaults = envDefaults();
  try {
    const rows = await prisma.appSetting.findMany();
    const stored: Partial<Record<SettingGroup, unknown>> = {};
    for (const r of rows) stored[r.key as SettingGroup] = r.value;
    const value = mergeSettings(stored, defaults);
    cache = { at: Date.now(), value };
    return value;
  } catch (err) {
    if (!warned) {
      warned = true;
      console.warn('[settings] 读取数据库配置失败，回退环境变量：', err instanceof Error ? err.message : err);
    }
    return defaults;
  }
}

export const loadLlmConfig = async (): Promise<LlmConfig> => llmConfigFrom(await getSettings());

// ── 写入 ─────────────────────────────────────────────────────────────────────

/** 校验单组配置（失败抛 422） */
export function parseSettingGroup<G extends SettingGroup>(group: G, value: unknown): AppSettings[G] {
  const parsed = SETTING_SCHEMAS[group].safeParse(value) as z.SafeParseReturnType<unknown, AppSettings[G]>;
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new ApiError(422, 'VALIDATION', message);
  }
  return parsed.data;
}

/** 审计明细：不记录密钥明文 */
export function settingAuditDetail(group: SettingGroup, value: unknown): Record<string, unknown> {
  if (group === 'llm' && value && typeof value === 'object') {
    const { apiKey, embeddingApiKey, ...rest } = value as LlmSettings;
    return { ...rest, apiKey: apiKey ? '******' : '', embeddingApiKey: embeddingApiKey ? '******' : '' };
  }
  return value as Record<string, unknown>;
}

/** 事务写入一组配置并记录审计；返回最新配置 */
export async function saveSettingGroup<G extends SettingGroup>(group: G, value: unknown, userId: string): Promise<AppSettings> {
  const parsed = parseSettingGroup(group, value);
  await prisma.$transaction([
    prisma.appSetting.upsert({
      where: { key: group },
      create: { key: group, value: toJson(parsed), updatedById: userId },
      update: { value: toJson(parsed), updatedAt: new Date(), updatedById: userId },
    }),
    prisma.auditLog.create({ data: { userId, action: 'settings.update', target: group, detail: toJson(settingAuditDetail(group, parsed)) } }),
  ]);
  invalidateSettings();
  return getSettings();
}

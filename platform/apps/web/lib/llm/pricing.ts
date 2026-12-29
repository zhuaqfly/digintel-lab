// 模型定价与成本估算：单价按「每百万 token」计，未收录模型返回 null（不计成本）
export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}
export interface Price {
  /** 每百万 token 单价 */
  prompt: number;
  completion: number;
  currency: string;
}

/** 参考单价表（人民币 / 每百万 token），按合同价调整；mock 不计费 */
export const PRICES: Record<string, Price> = {
  'volcengine/glm-5.4': { prompt: 8, completion: 24, currency: 'CNY' },
  mock: { prompt: 0, completion: 0, currency: 'CNY' },
};

/** 优先取环境变量对当前模型的覆盖（LLM_PRICE_*_PER_MTOK），其次 extra（/admin/settings 自定义单价），再匹配内置表 */
export function priceOf(model: string, extra?: Record<string, Price>): Price | null {
  const envPrompt = Number(process.env.LLM_PRICE_PROMPT_PER_MTOK);
  const envCompletion = Number(process.env.LLM_PRICE_COMPLETION_PER_MTOK);
  if (envPrompt > 0 || envCompletion > 0) return { prompt: envPrompt || 0, completion: envCompletion || 0, currency: 'CNY' };
  const short = model.split('/').pop() ?? model;
  const keys = extra ? [...Object.keys(extra), ...Object.keys(PRICES)] : Object.keys(PRICES);
  const matched = keys.find((k) => k === model || k.split('/').pop() === short);
  if (!matched) return null;
  return extra?.[matched] ?? PRICES[matched];
}

/** 成本（保留 6 位小数）；无法定价时返回 null */
export function estimateCost(model: string, usage: TokenUsage, extra?: Record<string, Price>): number | null {
  const price = priceOf(model, extra);
  if (!price) return null;
  const cost = (usage.promptTokens * price.prompt + usage.completionTokens * price.completion) / 1_000_000;
  return Math.round(cost * 1e6) / 1e6;
}

/** 用量用途（UsageRecord.purpose）；旧记录无 purpose，按 conversationId 有无回退为 chat / eval；embedding = 知识分块 / 查询向量化（只有输入 token） */
export const USAGE_PURPOSES = ['chat', 'eval', 'orchestration', 'extract', 'embedding', 'other'] as const;
export type UsagePurpose = (typeof USAGE_PURPOSES)[number];
export const USAGE_PURPOSE_LABEL: Record<UsagePurpose, string> = { chat: '对话', eval: '评测', orchestration: '编排', extract: '提取', embedding: '向量化', other: '其他' };

export interface UsageRow {
  id: string;
  userId: string;
  userName: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  cost: number | null;
  latencyMs: number;
  conversationId: string | null;
  purpose: string | null;
  skillId: string | null;
  createdAt: Date;
}
export interface UsageAggregate {
  total: { requests: number; promptTokens: number; completionTokens: number; cost: number; avgLatencyMs: number };
  byDay: { date: string; requests: number; cost: number }[];
  byUser: { userId: string; name: string; requests: number; cost: number }[];
  byModel: { model: string; requests: number; cost: number }[];
  /** 按用途汇总（仅计数；成本见 byModel × 单价） */
  byPurpose: Record<UsagePurpose, number>;
  /** 按 Skill 汇总（评测用途，skillId 非空的记录） */
  bySkill: { skillId: string; requests: number; promptTokens: number; completionTokens: number; cost: number }[];
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const roundBucket = <T extends { cost: number }>(b: T) => ({ ...b, cost: round6(b.cost) });

/** 归一化 purpose：已知值原样；未知 / 空值按旧逻辑回退（有 conversationId → chat，否则 eval） */
export function purposeOf(purpose: string | null | undefined, conversationId: string | null): UsagePurpose {
  if (purpose && (USAGE_PURPOSES as readonly string[]).includes(purpose) && purpose !== 'other') return purpose as UsagePurpose;
  return purpose ? 'other' : conversationId ? 'chat' : 'eval';
}

/** 按指定时区的本地日期分桶汇总；cost 为 null（未定价 / mock）按 0 计 */
export function aggregateUsage(rows: UsageRow[], timeZone: string): UsageAggregate {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const dayOf = (d: Date) => {
    const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  };
  const total = { requests: rows.length, promptTokens: 0, completionTokens: 0, cost: 0, avgLatencyMs: 0 };
  const days = new Map<string, { date: string; requests: number; cost: number }>();
  const users = new Map<string, { userId: string; name: string; requests: number; cost: number }>();
  const models = new Map<string, { model: string; requests: number; cost: number }>();
  const byPurpose: Record<UsagePurpose, number> = { chat: 0, eval: 0, orchestration: 0, extract: 0, embedding: 0, other: 0 };
  const skills = new Map<string, { skillId: string; requests: number; promptTokens: number; completionTokens: number; cost: number }>();
  let latency = 0;
  for (const r of rows) {
    const cost = r.cost ?? 0;
    total.promptTokens += r.promptTokens;
    total.completionTokens += r.completionTokens;
    total.cost += cost;
    latency += r.latencyMs;
    const date = dayOf(r.createdAt);
    const d = days.get(date) ?? { date, requests: 0, cost: 0 };
    d.requests++;
    d.cost += cost;
    days.set(date, d);
    const u = users.get(r.userId) ?? { userId: r.userId, name: r.userName, requests: 0, cost: 0 };
    u.requests++;
    u.cost += cost;
    users.set(r.userId, u);
    const m = models.get(r.model) ?? { model: r.model, requests: 0, cost: 0 };
    m.requests++;
    m.cost += cost;
    models.set(r.model, m);
    byPurpose[purposeOf(r.purpose, r.conversationId)]++;
    if (r.skillId) {
      const s = skills.get(r.skillId) ?? { skillId: r.skillId, requests: 0, promptTokens: 0, completionTokens: 0, cost: 0 };
      s.requests++;
      s.promptTokens += r.promptTokens;
      s.completionTokens += r.completionTokens;
      s.cost += r.cost ?? 0;
      skills.set(r.skillId, s);
    }
  }
  const byCost = (a: { cost: number; requests: number }, b: { cost: number; requests: number }) => b.cost - a.cost || b.requests - a.requests;
  return {
    total: { ...total, cost: round6(total.cost), avgLatencyMs: rows.length ? Math.round(latency / rows.length) : 0 },
    byDay: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map(roundBucket),
    byUser: [...users.values()].sort(byCost).map(roundBucket),
    byModel: [...models.values()].sort(byCost).map(roundBucket),
    byPurpose,
    bySkill: [...skills.values()].sort(byCost).map(roundBucket),
  };
}

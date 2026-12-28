// 模型提供方：mock（测试 / 演示）与 OpenAI 兼容流式接口。配置来源见 lib/settings（DB 覆盖 .env）

export interface LlmConfig {
  provider: string;
  model: string;
  baseUrl: string;
  apiKey: string;
  /** 上下文预算（字符），由 lib/context 负责截断 */
  maxContextChars: number;
  /** 单次回复的输出上限（token），避免回复过长 */
  maxOutputTokens: number;
  /** 关闭推理模型的思考输出（OpenAI 兼容网关的 thinking 参数；网关不认识时自动去掉重试） */
  disableThinking?: boolean;
  /** 备用模型（同一网关与密钥）：主模型瞬时故障且重试无效时按顺序切换 */
  fallbackModels?: string[];
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface StreamCallbacks {
  onToken?: (text: string) => void;
}

export interface StreamOptions {
  /** 覆盖配置中的输出上限（如结构化提取用更小的值） */
  maxOutputTokens?: number;
}

export interface StreamResult {
  text: string;
  usage: TokenUsage;
  /** 模型因达到输出上限而停止（finish_reason = length）：正文被截断，调用方应提示用户 */
  truncated?: boolean;
}

/** 模型调用的瞬时故障（网关断连 / 限流 / 5xx / 网关偶发的模型不存在）：一次自动重试即可恢复，不应直接让整次对话或评测失败 */
export function isTransientLlmError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  return /terminated|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|other side closed|socket hang up|模型服务返回 (429|5\d\d)/i.test(e.message)
    || /模型服务返回 404[：:].*(model|模型)/i.test(e.message);
}

/** 流式生成；返回完整文本与 token 用量（供应商未返回时按字符数估算）。
 *  瞬时故障：主模型自动重试一次，仍失败则依次切换备用模型；已向调用方推送过内容或请求已取消时不再重试 / 切换，避免回复重复 */
export async function streamChat(config: LlmConfig, messages: ChatMessage[], signal: AbortSignal, cb: StreamCallbacks = {}, opts: StreamOptions = {}): Promise<StreamResult> {
  if (config.provider === 'mock') return streamMock(messages, signal, cb);
  let streamed = false;
  const tracked: StreamCallbacks = { onToken: (text) => { streamed = true; cb.onToken?.(text); } };
  const candidates = [config.model, ...(config.fallbackModels ?? [])];
  let lastErr: unknown = new Error('没有可用的模型');
  for (const [i, model] of candidates.entries()) {
    const attempts = i === 0 ? 2 : 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        return await streamOpenAiCompatible({ ...config, model }, messages, signal, tracked, opts);
      } catch (e) {
        lastErr = e;
        if (streamed || signal.aborted || !isTransientLlmError(e)) throw e;
        if (attempt < attempts - 1) await sleep(800);
      }
    }
    if (i < candidates.length - 1) console.warn(`[llm] 模型 ${model} 瞬时故障，切换备用模型 ${candidates[i + 1]}：`, lastErr instanceof Error ? lastErr.message : lastErr);
  }
  throw lastErr;
}

function estimateUsage(messages: ChatMessage[], completion: string): TokenUsage {
  const promptChars = messages.reduce((n, m) => n + m.content.length, 0);
  return { promptTokens: Math.ceil(promptChars / 2), completionTokens: Math.ceil(completion.length / 2) };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw new Error('请求已取消');
}

/** mock 供应商：按阶段上下文生成结构化咨询结论（便于联调交付物生成） */
async function streamMock(messages: ChatMessage[], signal: AbortSignal, cb: StreamCallbacks): Promise<{ text: string; usage: TokenUsage }> {
  const system = messages.find((m) => m.role === 'system')?.content ?? '';
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const stage = /当前阶段[:：]\s*([^\n]+)/.exec(system)?.[1]?.trim() ?? '当前阶段';
  const activity = /当前活动[:：]\s*([^\n]+)/.exec(system)?.[1]?.trim() ?? '当前活动';
  const skillMatch = /参考技能[:：]\s*([^\n]+)/.exec(system)?.[1]?.trim();
  const chunk = 24;
  /** 按固定块大小流式推送文本 */
  const emit = async (text: string) => {
    let sent = 0;
    while (sent < text.length) {
      throwIfAborted(signal);
      cb.onToken?.(text.slice(sent, sent + chunk));
      sent += chunk;
      await sleep(12);
    }
  };

  // 成效关联（lib/assessments.linkOutcomes）：按提示词中的评估结论与成效清单返回 {维度: [成效]}，便于 mock 模式联调 affects 边
  if (system.includes('# 成效清单')) {
    const dims = [...system.matchAll(/^- (.+?)：/gm)].map((m) => m[1]);
    const outs = [...system.split('# 成效清单')[1].matchAll(/^- (.+)$/gm)].map((m) => m[1].trim());
    const text = JSON.stringify(Object.fromEntries(dims.map((d, i) => [d, i % 2 === 0 && outs[0] ? [outs[0]] : []])));
    await emit(text);
    return { text, usage: estimateUsage(messages, text) };
  }

  // 评估结论提取（lib/assessments）：按提示词中的能力域返回可解析的示例 JSON，便于 mock 模式联调结论看板与图谱同步
  if (system.includes('"assessments"')) {
    const userRef = /\[用户 \| id=([^\]]+)\]/.exec(lastUser)?.[1] ?? '';
    const dims = /能力域[:：]\s*([^\n，]+)/.exec(system)?.[1]?.split('、').filter(Boolean) ?? [];
    const d1 = dims[0] ?? '战略与目标';
    const d2 = dims[1] ?? '数据与系统';
    const text = JSON.stringify({
      assessments: [
        { dimension: d1, score: 3, level: 'L3', note: '转型目标已明确，量化指标待补充', evidence: [{ kind: 'message', ref: userRef, snippet: '对话中提到已发布数字化转型规划' }] },
        { dimension: d2, score: 2, level: 'L2', note: '系统分散，主数据标准缺失', evidence: [{ kind: 'message', ref: userRef, snippet: '对话中提到数据孤岛问题' }] },
      ],
    });
    await emit(text);
    return { text, usage: estimateUsage(messages, text) };
  }

  // Skill rubric 评审（packages/eval）：按用户消息中的评审条目返回可解析的评分 JSON，便于 mock 模式联调评测
  if (system.includes('评审员')) {
    const criteria = [...lastUser.matchAll(/^- (.+?)（权重 [\d.]+）$/gm)].map((m) => m[1]);
    const text = JSON.stringify({ scores: criteria.map((c) => ({ criterion: c, score: 4 })), reason: 'mock 评审：结构完整，结论有依据，建议可落地' });
    await emit(text);
    return { text, usage: estimateUsage(messages, text) };
  }

  const text = [
    `## ${stage} · ${activity} 分析结论`,
    '',
    `针对您提出的问题「${lastUser.replace(/\s+/g, ' ').slice(0, 80)}」，结合项目画像与本阶段门禁要求，形成如下初步结论：`,
    '',
    '### 1. 现状与问题',
    '- 客户在战略层面已明确数智化转型的方向，但目标与业务价值之间的关联尚未量化。',
    '- 现有系统与数据分散在不同部门，缺乏统一的责任主体与标准体系。',
    '- 关键干系人对范围与优先级的认知存在差异，需要在启动阶段完成对齐。',
    '',
    '### 2. 关键发现',
    '| 维度 | 现状 | 差距 | 优先级 |',
    '| --- | --- | --- | --- |',
    '| 战略与目标 | 已有转型愿景 | 缺少量化目标与度量口径 | 高 |',
    '| 数据与系统 | 系统数量多、数据孤岛 | 主数据与标准缺失 | 高 |',
    '| 组织与人才 | IT 团队承担主要职责 | 业务部门参与不足 | 中 |',
    '',
    '### 3. 建议与下一步',
    '1. 以业务价值为主线，补充量化的转型目标与度量指标。',
    '2. 在本阶段交付物中明确差距清单，并与客户逐项确认。',
    `3. 按参考技能「${skillMatch || '本阶段技能'}」的方法论完善分析过程与证据。`,
    '',
    '> 以上为 mock 供应商生成的示例内容，仅用于流程联调；配置 LLM_API_KEY 后将由真实模型生成。',
  ].join('\n');

  await emit(text);
  return { text, usage: estimateUsage(messages, text) };
}

async function streamOpenAiCompatible(config: LlmConfig, messages: ChatMessage[], signal: AbortSignal, cb: StreamCallbacks, opts: StreamOptions): Promise<StreamResult> {
  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: opts.maxOutputTokens ?? config.maxOutputTokens,
  };
  if (config.disableThinking) body.thinking = { type: 'disabled' };
  let res = await fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify(body),
    signal,
  });
  // 网关不支持 thinking 参数（400）时去掉它重试一次
  if (!res.ok && body.thinking) {
    delete body.thinking;
    res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify(body),
      signal,
    });
  }
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    throw new Error(`模型服务返回 ${res.status}${detail ? `：${detail.slice(0, 200)}` : ''}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let usage: TokenUsage | null = null;
  let truncated = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const s = line.trim();
      if (!s.startsWith('data:')) continue;
      const payload = s.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const json = JSON.parse(payload) as { choices?: { delta?: { content?: string }; finish_reason?: string | null }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
        const choice = json.choices?.[0];
        const delta = choice?.delta?.content;
        if (delta) {
          text += delta;
          cb.onToken?.(delta);
        }
        if (choice?.finish_reason === 'length') truncated = true;
        if (json.usage) {
          usage = { promptTokens: json.usage.prompt_tokens ?? 0, completionTokens: json.usage.completion_tokens ?? 0 };
        }
      } catch {
        /* 忽略非 JSON 行 */
      }
    }
  }
  return { text, usage: usage ?? estimateUsage(messages, text), truncated };
}

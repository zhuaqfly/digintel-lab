'use client';

// 系统配置：模型网关 / 评测门禁 / 编排与检索 / 系统信息（分组保存，立即生效，无需重启）
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { PageHeader } from '@/components/shell/PageHeader';

type Tab = 'llm' | 'gates' | 'orchestration' | 'system';
type Group = 'llm' | 'gates' | 'orchestration' | 'knowledge';

interface Settings {
  llm: { provider: string; model: string; baseUrl: string; apiKey: string; apiKeySet: boolean; maxContextChars: number; maxOutputTokens: number; disableThinking: boolean; embeddingModel: string; embeddingBaseUrl: string; embeddingApiKey: string; embeddingApiKeySet: boolean; fallbackModels: string[]; prices: Record<string, { prompt: number; completion: number; currency: string }> };
  gates: { minScore: number; maxFailed: number };
  orchestration: { maxStepAttempts: number };
  knowledge: { topK: number; vectorWeight: number; redactEnabled: boolean; redactPatterns: string[]; synonyms: string[]; kindWeights: Record<'methodology' | 'case' | 'benchmark' | 'industry' | 'document', number> };
}

const KIND_LABELS: { key: keyof Settings['knowledge']['kindWeights']; label: string }[] = [
  { key: 'methodology', label: '方法论' },
  { key: 'case', label: '案例' },
  { key: 'benchmark', label: '基准' },
  { key: 'industry', label: '行业资料' },
  { key: 'document', label: '项目资料' },
];

interface Overview {
  version: string;
  nodeEnv: string;
  db: { ok: boolean };
}

/** 检索测试结果：命中条目 + 实际使用的检索词（含同义词扩展） */
interface Probe {
  items: { id: string; title: string; source: string; score: number; snippet: string; parts?: { keyword: number | null; vector: number | null } }[];
  terms: { term: string; weight: number }[];
}

/** 重新向量化的结果：回填统计 + 自动重跑检索回归的状态 */
interface ReembedResult {
  embedded: number;
  failed: number;
  eval: { status: 'skipped' | 'unchanged' | 'done' | 'error'; error?: string; run?: { passed: number; failed: number } };
}

function evalText(e: ReembedResult['eval']): string {
  if (e.status === 'done') return `检索回归已重跑：通过 ${e.run?.passed ?? 0}，失败 ${e.run?.failed ?? 0}`;
  if (e.status === 'unchanged') return '最近一次检索回归仍有效，无需重跑';
  if (e.status === 'skipped') return '尚无检索回归用例，未重跑';
  return `检索回归重跑失败：${e.error ?? '未知错误'}`;
}

const TABS: { key: Tab; label: string }[] = [
  { key: 'llm', label: '模型网关' },
  { key: 'gates', label: '评测门禁' },
  { key: 'orchestration', label: '编排与检索' },
  { key: 'system', label: '系统信息' },
];

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? `请求失败 ${res.status}`);
  return data as T;
}

export default function SettingsPage() {
  const [tab, setTab] = useState<Tab>('llm');
  const [llm, setLlm] = useState<Settings['llm'] | null>(null);
  const [pricesText, setPricesText] = useState('');
  const [fallbackText, setFallbackText] = useState('');
  const [redactText, setRedactText] = useState('');
  const [synonymText, setSynonymText] = useState('');
  const [probeQuery, setProbeQuery] = useState('');
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<Probe | null>(null);
  const [gates, setGates] = useState<Settings['gates'] | null>(null);
  const [orch, setOrch] = useState<Settings['orchestration'] | null>(null);
  const [kb, setKb] = useState<Settings['knowledge'] | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  // 密钥编辑：draft 非空 = 使用新值；clear = 清除；二者皆空 = 保留当前密钥（服务端脱敏，前端不持有明文）
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [apiKeyClear, setApiKeyClear] = useState(false);
  const [embApiKeyDraft, setEmbApiKeyDraft] = useState('');
  const [embApiKeyClear, setEmbApiKeyClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [embedStatus, setEmbedStatus] = useState<{ configured: boolean; model: string | null; embedded: number; total: number; pending: number } | null>(null);
  const [embedding, setEmbedding] = useState(false);

  const load = useCallback(async () => {
    const data = await api<{ settings: Settings }>('/api/admin/settings');
    setLlm(data.settings.llm);
    setPricesText(JSON.stringify(data.settings.llm.prices, null, 2));
    setFallbackText(data.settings.llm.fallbackModels.join(', '));
    setApiKeyDraft('');
    setApiKeyClear(false);
    setEmbApiKeyDraft('');
    setEmbApiKeyClear(false);
    setGates(data.settings.gates);
    setOrch(data.settings.orchestration);
    setKb(data.settings.knowledge);
    setRedactText(data.settings.knowledge.redactPatterns.join('\n'));
    setSynonymText(data.settings.knowledge.synonyms.join('\n'));
  }, []);

  const refreshEmbedStatus = useCallback(() => api<{ configured: boolean; model: string | null; embedded: number; total: number; pending: number }>('/api/admin/knowledge/embed').then(setEmbedStatus).catch(() => setEmbedStatus(null)), []);

  useEffect(() => {
    void load().catch((e) => setMessage({ kind: 'err', text: e instanceof Error ? e.message : '加载失败' }));
    void refreshEmbedStatus();
    api<Overview>('/api/admin/overview')
      .then(setOverview)
      .catch(() => setOverview(null));
  }, [load, refreshEmbedStatus]);

  /** 依次保存多组配置；任一失败即停止并提示 */
  async function saveAll(entries: { group: Group; value: unknown }[]) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      for (const e of entries) {
        await api('/api/admin/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(e) });
      }
      setMessage({ kind: 'ok', text: '已保存并即时生效' });
      await load();
      // 保存模型网关后服务端会在后台向量化，此处先刷新配置状态；块数以向量化完成后的刷新为准
      void refreshEmbedStatus();
    } catch (e) {
      setMessage({ kind: 'err', text: e instanceof Error ? e.message : '保存失败' });
    } finally {
      setBusy(false);
    }
  }

  const save = (group: Group, value: unknown) => saveAll([{ group, value }]);

  /** 检索测试：按已保存的配置在全局范围检索，验证同义词 / topK 的效果 */
  async function runProbe() {
    const q = probeQuery.trim();
    if (!q || probing) return;
    setProbing(true);
    setMessage(null);
    try {
      setProbe(await api<Probe>(`/api/admin/knowledge/search?q=${encodeURIComponent(q)}`));
    } catch (e) {
      setMessage({ kind: 'err', text: e instanceof Error ? e.message : '检索失败' });
    } finally {
      setProbing(false);
    }
  }

  /** 手动重新向量化：为缺向量 / 模型已变更的分块补齐，服务端完成后自动重跑检索回归 */
  async function reembed() {
    if (embedding) return;
    setEmbedding(true);
    setMessage(null);
    try {
      const r = await api<ReembedResult>('/api/admin/knowledge/embed', { method: 'POST' });
      const head = r.embedded || r.failed ? `已重新向量化 ${r.embedded} 块，失败 ${r.failed} 块` : '全部分块已有当前模型的向量，无需重新向量化';
      setMessage({ kind: r.failed || r.eval.status === 'error' ? 'err' : 'ok', text: `${head}；${evalText(r.eval)}` });
      void refreshEmbedStatus();
    } catch (e) {
      setMessage({ kind: 'err', text: e instanceof Error ? e.message : '向量化失败' });
    } finally {
      setEmbedding(false);
    }
  }

  async function testConnection() {
    if (!llm || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      // draft 为空时服务端自动使用当前已保存的密钥
      const r = await api<{ ok: boolean; latencyMs: number; message: string }>('/api/admin/settings/llm/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: llm.provider, baseUrl: llm.baseUrl, apiKey: apiKeyDraft.trim() }),
      });
      setMessage({ kind: r.ok ? 'ok' : 'err', text: `${r.message}（${r.latencyMs} ms）` });
    } catch (e) {
      setMessage({ kind: 'err', text: e instanceof Error ? e.message : '测试失败' });
    } finally {
      setBusy(false);
    }
  }

  function saveLlm() {
    if (!llm) return;
    let prices: unknown;
    try {
      prices = pricesText.trim() ? JSON.parse(pricesText) : {};
    } catch {
      setMessage({ kind: 'err', text: '单价 JSON 格式错误' });
      return;
    }
    void save('llm', {
      provider: llm.provider,
      model: llm.model,
      baseUrl: llm.baseUrl,
      apiKey: apiKeyClear ? null : apiKeyDraft.trim(),
      maxContextChars: Number(llm.maxContextChars),
      maxOutputTokens: Number(llm.maxOutputTokens),
      disableThinking: llm.disableThinking,
      embeddingModel: llm.embeddingModel,
      embeddingBaseUrl: llm.embeddingBaseUrl,
      embeddingApiKey: embApiKeyClear ? null : embApiKeyDraft.trim(),
      fallbackModels: fallbackText.split(',').map((s) => s.trim()).filter(Boolean),
      prices,
    });
  }

  return (
    <div>
      <PageHeader title="系统配置" subtitle="配置保存在数据库并覆盖 .env，保存后即时生效（5 秒内），无需重启。密钥以明文存储于数据库，请仅授予管理员访问。" />

      <div className="mt-4 flex gap-1 border-b border-slate-200">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => {
              setTab(t.key);
              setMessage(null);
            }}
            className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${tab === t.key ? 'border-blue-700 font-medium text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {message ? <p className={`mt-3 rounded border px-3 py-2 text-sm ${message.kind === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-red-200 bg-red-50 text-red-700'}`}>{message.text}</p> : null}

      {!llm || !gates || !orch || !kb ? (
        <p className="mt-4 text-sm text-slate-500">加载中…</p>
      ) : tab === 'llm' ? (
        <div className="card mt-4 max-w-2xl space-y-3 p-4">
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <div className="label">供应商</div>
              <select className="select" value={llm.provider} onChange={(e) => setLlm({ ...llm, provider: e.target.value })}>
                <option value="mock">mock（演示 / 测试）</option>
                <option value="openai">openai（OpenAI 兼容网关）</option>
              </select>
            </div>
            <div>
              <div className="label">模型名</div>
              <input className="input" value={llm.model} onChange={(e) => setLlm({ ...llm, model: e.target.value })} />
            </div>
            <div>
              <div className="label">Base URL（如 https://host/v1）</div>
              <input className="input" value={llm.baseUrl} onChange={(e) => setLlm({ ...llm, baseUrl: e.target.value })} />
            </div>
            <div>
              <div className="label">API Key{apiKeyClear ? '（保存后清除）' : llm.apiKeySet ? `（已配置 ${llm.apiKey}，留空保留）` : '（未配置）'}</div>
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                placeholder={llm.apiKeySet ? '••••••（留空保留）' : 'sk-…'}
                value={apiKeyDraft}
                onChange={(e) => {
                  setApiKeyDraft(e.target.value);
                  setApiKeyClear(false);
                }}
              />
              {llm.apiKeySet && !apiKeyClear ? (
                <button type="button" className="btn btn-danger btn-sm mt-1" onClick={() => { setApiKeyDraft(''); setApiKeyClear(true); }}>
                  清除密钥
                </button>
              ) : null}
            </div>
            <div>
              <div className="label">上下文预算（字符）</div>
              <input className="input" type="number" min={1000} max={4000000} value={llm.maxContextChars} onChange={(e) => setLlm({ ...llm, maxContextChars: Number(e.target.value) })} />
            </div>
            <div>
              <div className="label">单次回复上限（token，控制回复长度与成本）</div>
              <input className="input" type="number" min={200} max={32000} value={llm.maxOutputTokens} onChange={(e) => setLlm({ ...llm, maxOutputTokens: Number(e.target.value) })} />
            </div>
            <div className="flex items-center gap-2">
              <input id="disable-thinking" type="checkbox" checked={llm.disableThinking} onChange={(e) => setLlm({ ...llm, disableThinking: e.target.checked })} />
              <label htmlFor="disable-thinking" className="label cursor-pointer">
                关闭推理模型的「思考」输出（思考 token 计入上限与费用，易导致正文为空；网关不支持时自动忽略）
              </label>
            </div>
            <div className="md:col-span-2">
              <div className="label">Embedding 模型（留空则仅关键词检索；填写后知识分块会自动向量化，检索按「向量权重」融合关键词与余弦相似度）</div>
              <div className="grid gap-3 md:grid-cols-3">
                <input className="input" value={llm.embeddingModel} onChange={(e) => setLlm({ ...llm, embeddingModel: e.target.value })} placeholder="text-embedding-v3" />
                <input className="input" value={llm.embeddingBaseUrl} onChange={(e) => setLlm({ ...llm, embeddingBaseUrl: e.target.value })} placeholder="Base URL（留空复用上方网关）" />
                <div>
                  <input
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    placeholder={llm.embeddingApiKeySet ? `••••••（已配置 ${llm.embeddingApiKey}，留空保留）` : 'API Key（留空复用上方密钥）'}
                    value={embApiKeyDraft}
                    onChange={(e) => {
                      setEmbApiKeyDraft(e.target.value);
                      setEmbApiKeyClear(false);
                    }}
                  />
                  {llm.embeddingApiKeySet && !embApiKeyClear ? (
                    <button type="button" className="btn btn-danger btn-sm mt-1" onClick={() => { setEmbApiKeyDraft(''); setEmbApiKeyClear(true); }}>
                      清除 Embedding 密钥
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
            <div className="md:col-span-2">
              <div className="label">备用模型（逗号分隔，最多 3 个；主模型限流 / 断连 / 5xx 且重试无效时按顺序切换，使用同一网关与密钥）</div>
              <input className="input" value={fallbackText} onChange={(e) => setFallbackText(e.target.value)} placeholder="deepseek-chat, gpt-4o-mini" />
            </div>
          </div>
          <div>
            <div className="label">自定义单价（每百万 token，JSON；按模型名匹配，优先于内置价目）</div>
            <textarea className="input h-24 font-mono text-xs" value={pricesText} onChange={(e) => setPricesText(e.target.value)} placeholder='{"deepseek-chat": {"prompt": 1, "completion": 2}}' />
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={saveLlm}>
              保存
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void testConnection()}>
              测试连接
            </button>
          </div>
        </div>
      ) : tab === 'gates' ? (
        <div className="card mt-4 max-w-xl space-y-3 p-4">
          <p className="text-xs text-slate-500">Skill 发布门禁：最近一次评测的均分不低于阈值、失败用例数不超过上限，且评测版本与发布版本一致。知识检索回归共用同一阈值（另要求用例数与最近一次运行一致，且运行后检索条数 / 同义词 / 条目类型权重 / 向量权重 / Embedding 模型及回归命中的知识条目未变更），未通过时阻断全部项目类型启动与能力发布。</p>
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <div className="label">最低均分（0–5）</div>
              <input className="input" type="number" step={0.5} min={0} max={5} value={gates.minScore} onChange={(e) => setGates({ ...gates, minScore: Number(e.target.value) })} />
            </div>
            <div>
              <div className="label">最大失败用例数</div>
              <input className="input" type="number" min={0} max={1000} value={gates.maxFailed} onChange={(e) => setGates({ ...gates, maxFailed: Number(e.target.value) })} />
            </div>
          </div>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save('gates', gates)}>
            保存
          </button>
        </div>
      ) : tab === 'orchestration' ? (
        <div className="card mt-4 max-w-xl space-y-3 p-4">
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <div className="label">编排单步最大尝试次数（1–10）</div>
              <input className="input" type="number" min={1} max={10} value={orch.maxStepAttempts} onChange={(e) => setOrch({ ...orch, maxStepAttempts: Number(e.target.value) })} />
            </div>
            <div>
              <div className="label">知识库检索条数（1–50）</div>
              <input className="input" type="number" min={1} max={50} value={kb.topK} onChange={(e) => setKb({ ...kb, topK: Number(e.target.value) })} />
            </div>
            <div>
              <div className="label">向量权重（0–1；混合得分 = 权重 × 余弦相似度 + (1 − 权重) × 关键词得分，两侧各自归一化；0 = 仅关键词；需先配置 Embedding 模型）</div>
              <input className="input" type="number" min={0} max={1} step={0.05} value={kb.vectorWeight} onChange={(e) => setKb({ ...kb, vectorWeight: Number(e.target.value) })} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span>
              {!embedStatus ? '向量检索：—' : !embedStatus.configured ? '向量检索：未配置 Embedding 模型（仅关键词）' : `向量检索：${embedStatus.model} · 已向量化 ${embedStatus.embedded}/${embedStatus.total}${embedStatus.pending ? `，缺失 ${embedStatus.pending}` : ''}`}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!embedStatus?.configured || embedding}
              title="为缺向量 / Embedding 模型已变更的分块重新生成向量，完成后自动重跑检索回归以解除门禁阻断；全部块已有向量时不会调用网关"
              onClick={() => void reembed()}
            >
              {embedding ? '向量化中…' : '重新向量化'}
            </button>
            <span className="text-[11px] text-slate-500">在「模型网关」配置 Embedding 模型后保存即自动向量化；网关恢复后可在此补齐缺失的向量</span>
          </div>
          <div>
            <div className="label">条目类型权重（检索得分乘以该系数，0.1–3；缺省方法论 / 基准偏重，行业资料偏轻）</div>
            <div className="grid grid-cols-5 gap-2">
              {KIND_LABELS.map((k) => (
                <label key={k.key} className="text-xs text-slate-600">
                  <span className="mb-1 block">{k.label}</span>
                  <input className="input" type="number" min={0.1} max={3} step={0.05} value={kb.kindWeights[k.key]} onChange={(e) => setKb({ ...kb, kindWeights: { ...kb.kindWeights, [k.key]: Number(e.target.value) } })} />
                </label>
              ))}
            </div>
          </div>
          <div className="space-y-1">
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={kb.redactEnabled} onChange={(e) => setKb({ ...kb, redactEnabled: e.target.checked })} />
              资料入库脱敏（遮蔽手机 / 身份证 / 银行卡 / 邮箱；含敏感信息的资料原文仅管理员可下载）
            </label>
            <div className="label">额外脱敏正则（每行一条，匹配内容整体替换为 [已脱敏]）</div>
            <textarea className="input min-h-20 font-mono" value={redactText} onChange={(e) => setRedactText(e.target.value)} placeholder={'PRJ-\\d{4}-\\d{4}'} />
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={reindexing}
                title="按当前（已保存的）脱敏设置重新解析并入库全部项目资料；规则变更或存量资料未脱敏时使用"
                onClick={() => {
                  setReindexing(true);
                  api<{ total: number; redacted: number; failed: number }>('/api/admin/knowledge/reindex', { method: 'POST' })
                    .then((r) => setMessage({ kind: 'ok', text: `已重建 ${r.total} 份资料的知识索引：含敏感信息 ${r.redacted} 份（原文仅管理员可下载），解析失败 ${r.failed} 份` }))
                    .catch((e) => setMessage({ kind: 'err', text: e instanceof Error ? e.message : '重建失败' }))
                    .finally(() => setReindexing(false));
                }}
              >
                {reindexing ? '重建中…' : '按当前设置重新脱敏全部资料'}
              </button>
              <Link href="/admin/knowledge" className="btn btn-ghost" title="查看全部知识条目（类型 / 主题域 / 分块 / 所属项目），可单条重建">
                知识条目总览
              </Link>
              <Link href="/admin/evals" className="btn btn-ghost" title="用问题 → 期望命中的知识标题验证检索排序没有退化">
                检索回归
              </Link>
              <span className="text-[11px] text-slate-500">修改脱敏规则后需先保存，再执行此操作；仅重建知识库文本，不影响原文件</span>
            </div>
          </div>
          <div className="space-y-1">
            <div className="label">检索同义词（每行「标准词:同义词1,同义词2」，最多 50 行；提问命中标准词时同时检索同义词）</div>
            <textarea className="input min-h-20 font-mono" value={synonymText} onChange={(e) => setSynonymText(e.target.value)} placeholder={'数据标准:数据规范,数据标准规范\n覆盖率:达标率'} />
          </div>
          <div className="space-y-1">
            <div className="label">检索测试（按已保存的配置在全局范围检索；修改检索条数 / 同义词 / 向量权重后先保存再测试；混合模式下得分为 0–1 的融合分）</div>
            <div className="flex gap-2">
              <input
                className="input"
                value={probeQuery}
                onChange={(e) => setProbeQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runProbe();
                }}
                placeholder="输入一个问题，例如：数据标准覆盖率怎么算"
              />
              <button type="button" className="btn btn-ghost shrink-0" disabled={probing || !probeQuery.trim()} onClick={() => void runProbe()}>
                {probing ? '检索中…' : '测试'}
              </button>
            </div>
            {probe ? (
              <div className="space-y-2 rounded border border-slate-200 bg-slate-50 p-2 text-xs">
                <div className="text-slate-500">检索词：{probe.terms.map((t) => t.term + '（' + t.weight + '）').join('、') || '—'} · 检索模式：{probe.items.some((h) => h.parts) ? '混合（关键词 + 向量，得分 = 融合分）' : '仅关键词（得分 = 原始分）'}</div>
                {probe.items.length === 0 ? (
                  <div className="text-slate-500">无命中</div>
                ) : (
                  probe.items.map((h, i) => (
                    <div key={h.id}>
                      <div className="text-slate-800">
                        <span className="font-medium">{i + 1}. {h.title}</span>
                        <span className="ml-2 text-slate-500">
                          {h.source} · 得分 {h.score}
                          {h.parts ? `（关键词 ${h.parts.keyword ?? '—'} · 向量 ${h.parts.vector ?? '—'}）` : ''}
                        </span>
                      </div>
                      <div className="line-clamp-2 text-slate-500">{h.snippet}</div>
                    </div>
                  ))
                )}
              </div>
            ) : null}
          </div>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void saveAll([{ group: 'orchestration', value: orch }, { group: 'knowledge', value: { ...kb, redactPatterns: redactText.split('\n').map((s) => s.trim()).filter(Boolean), synonyms: synonymText.split('\n').map((s) => s.trim()).filter(Boolean) } }])}>
            保存
          </button>
        </div>
      ) : (
        <div className="card mt-4 max-w-xl space-y-1 p-4 text-xs text-slate-600">
          <div className="mb-2 text-sm font-medium text-slate-800">运行信息</div>
          <div className="flex justify-between">
            <span>版本</span>
            <span>{overview?.version ?? '—'}</span>
          </div>
          <div className="flex justify-between">
            <span>运行环境</span>
            <span>{overview?.nodeEnv ?? '—'}</span>
          </div>
          <div className="flex justify-between">
            <span>数据库</span>
            <span>{overview ? (overview.db.ok ? '正常' : '不可用') : '—'}</span>
          </div>
          <p className="mt-3 text-slate-500">环境变量仅作为初始值；在此页面保存过的分组以数据库为准。删除 AppSetting 对应行可恢复为 .env 值。</p>
        </div>
      )}
    </div>
  );
}

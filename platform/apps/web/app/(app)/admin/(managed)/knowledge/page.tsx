'use client';

// 知识条目总览（仅管理员）：方法论 / 案例 / 基准 / 行业 / 项目资料，按类型 / 主题域 / 分块数 / 所属项目查看；搜索、筛选、单条重建、点击标题预览正文与分块；支持 ?q= 预设搜索词
// 手动条目：工具栏「新建知识条目」录入案例 / 基准 / 行业 / 方法论（source = manual:<uuid>），正文可直接粘贴或上传 md / txt / docx / pdf 由服务端解析（经脱敏）；
// 可选所属项目（有值 = 项目私有，仅该项目检索命中；留空 = 全局共享）；详情行可编辑 / 删除；不来自文件，不参与失效清理
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { PageHeader } from '@/components/shell/PageHeader';
import { api } from '@/lib/eval-run-client';

const KINDS: { key: string; label: string; badge: string }[] = [
  { key: 'methodology', label: '方法论', badge: 'bg-indigo-50 text-indigo-700' },
  { key: 'case', label: '案例', badge: 'bg-emerald-50 text-emerald-700' },
  { key: 'benchmark', label: '基准', badge: 'bg-amber-50 text-amber-700' },
  { key: 'industry', label: '行业', badge: 'bg-sky-50 text-sky-700' },
  { key: 'document', label: '项目资料', badge: 'bg-slate-100 text-slate-700' },
];
const kindOf = (k: string) => KINDS.find((x) => x.key === k);
/** 手动条目可用的类型（项目资料只能来自上传文档） */
const MANUAL_KINDS = KINDS.filter((k) => k.key !== 'document');
/** 来源是否为手动录入（manual:<uuid>） */
const isManual = (source: string) => source.startsWith('manual:');
/** 标签输入：中英文逗号分隔 */
const parseTags = (s: string) => [...new Set(s.split(/[,，]/).map((t) => t.trim()).filter(Boolean))];

interface ItemRow {
  id: string;
  kind: string;
  title: string;
  source: string;
  domainId: string | null;
  domainName: string | null;
  tags: string[];
  chunks: number;
  projectId: string | null;
  projectName: string | null;
  createdAt: string;
}
interface ListResponse {
  items: ItemRow[];
  total: number;
  counts: Record<string, number>;
  /** 可选主题域（新建 / 编辑手动条目用），按能力目录顺序 */
  domains: { id: string; name: string }[];
  /** 可选所属项目（新建 / 编辑手动条目用），按名称排序 */
  projects: { id: string; name: string }[];
}
/** POST / PUT / DELETE 手动条目的响应：自动重跑检索回归的结果（项目私有条目不参与全局回归，为 null）；redactCount = 上传文件解析时脱敏的片段数 */
interface MutationResponse {
  ok: true;
  id?: string;
  title?: string;
  chunks?: number;
  redactCount?: number;
  retrievalEval: RetrievalRerun | null;
}
/** 手动条目表单：id 为空 = 新建；file 有值 = 上传文件由服务端解析为正文（此时不提交 content） */
interface ManualForm {
  id: string | null;
  title: string;
  kind: string;
  domainId: string;
  /** 所属项目 id；空 = 全局共享 */
  projectId: string;
  /** 逗号分隔的标签原文 */
  tags: string;
  content: string;
  file: File | null;
}
const emptyForm = (): ManualForm => ({ id: null, title: '', kind: 'case', domainId: '', projectId: '', tags: '', content: '', file: null });
interface ReindexResponse {
  chunks: number;
  parseStatus: string | null;
  parseError: string | null;
  /** 全局条目重建后自动重跑检索回归的结果；项目资料不参与全局检索，为 null */
  retrievalEval: RetrievalRerun | null;
}
/** POST /api/admin/knowledge/prune：清理失效条目的统计 + 自动重跑检索回归的结果 */
interface PruneResponse {
  global: number;
  documents: number;
  retrievalEval: RetrievalRerun;
}
/** 自动重跑检索回归的结果：skipped = 尚无用例；done = 已生成运行记录；error = 失败原因（门禁保持阻断） */
type RetrievalRerun = { status: 'skipped' } | { status: 'done'; run: { passed: number; failed: number } } | { status: 'error'; error: string };
/** 操作提示追加检索回归重跑结果（任一为错误即错误；未触发 / 无用例时原样返回） */
function withRerun(base: { kind: 'ok' | 'err'; text: string }, rerun: RetrievalRerun | null | undefined): { kind: 'ok' | 'err'; text: string } {
  if (rerun?.status === 'done') return { kind: base.kind, text: `${base.text}；检索回归已自动重跑（通过 ${rerun.run.passed}/${rerun.run.passed + rerun.run.failed}）` };
  if (rerun?.status === 'error') return { kind: 'err', text: `${base.text}；检索回归自动重跑失败：${rerun.error}` };
  return base;
}
interface DetailChunk {
  id: string;
  seq: number;
  text: string;
}
/** GET /api/admin/knowledge/items/[id]：条目详情（正文 + 分块） */
interface DetailResponse {
  item: ItemRow & { contentLength: number; contentHash: string };
  content: string;
  chunks: DetailChunk[];
}
/** 分块正文超过该长度时默认折叠 */
const CHUNK_PREVIEW_CHARS = 300;

export default function KnowledgePage() {
  /** 输入框内容；回车 / 点击搜索后生效 */
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [limit, setLimit] = useState(20);
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState('');
  const [rebuilding, setRebuilding] = useState<string | null>(null);
  const [pruning, setPruning] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [tick, setTick] = useState(0);
  /** 当前展开详情的条目：data 为 null 且 error 为空表示加载中 */
  const [detail, setDetail] = useState<{ id: string; data: DetailResponse | null; error: string } | null>(null);
  /** 手动条目表单：null = 关闭 */
  const [form, setForm] = useState<ManualForm | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    // ?q= 预设搜索词（如从评测页的检索命中跳转而来）
    setQuery((cur) => cur || new URLSearchParams(window.location.search).get('q') || '');
    const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (query) qs.set('q', query);
    if (kind) qs.set('kind', kind);
    try {
      setData(await api<ListResponse>(`/api/admin/knowledge/items?${qs}`));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    }
  }, [query, kind, limit, offset]);

  useEffect(() => {
    void load();
  }, [load, tick]);

  /** 重建单个条目：按来源重新解析并强制重建分块，完成后刷新列表 */
  async function rebuild(it: ItemRow) {
    if (rebuilding) return;
    setRebuilding(it.id);
    setMessage(null);
    try {
      const r = await api<ReindexResponse>(`/api/admin/knowledge/items/${it.id}/reindex`, { method: 'POST' });
      setMessage(withRerun(r.parseStatus === 'failed' ? { kind: 'err', text: `「${it.title}」解析失败：${r.parseError ?? '未知原因'}` } : { kind: 'ok', text: `已重建「${it.title}」：${r.chunks} 个分块` }, r.retrievalEval));
      setTick((t) => t + 1);
    } catch (e) {
      setMessage({ kind: 'err', text: e instanceof Error ? e.message : '重建失败' });
    } finally {
      setRebuilding(null);
    }
  }

  /** 立即清理失效条目：来源已不在能力目录 / 知识库文件、或对应资料已删除的条目；完成后刷新列表 */
  async function pruneStale() {
    if (pruning) return;
    setPruning(true);
    setMessage(null);
    try {
      const r = await api<PruneResponse>('/api/admin/knowledge/prune', { method: 'POST' });
      const n = r.global + r.documents;
      setMessage(withRerun(n === 0 ? { kind: 'ok', text: '没有需要清理的失效条目' } : { kind: 'ok', text: `已清理 ${n} 个失效条目（全局 ${r.global} / 项目资料 ${r.documents}）` }, r.retrievalEval));
      setTick((t) => t + 1);
    } catch (e) {
      setMessage({ kind: 'err', text: e instanceof Error ? e.message : '清理失败' });
    } finally {
      setPruning(false);
    }
  }

  /** 展开 / 收起条目详情：正文长度、哈希与分块列表 */
  async function toggleDetail(it: ItemRow) {
    if (detail?.id === it.id) {
      setDetail(null);
      return;
    }
    setDetail({ id: it.id, data: null, error: '' });
    try {
      setDetail({ id: it.id, data: await api<DetailResponse>(`/api/admin/knowledge/items/${it.id}`), error: '' });
    } catch (e) {
      setDetail({ id: it.id, data: null, error: e instanceof Error ? e.message : '加载失败' });
    }
  }

  /** 编辑手动条目：正文取自已展开的详情，未展开时先加载 */
  async function openEdit(it: ItemRow) {
    try {
      const d = detail?.id === it.id && detail.data ? detail.data : await api<DetailResponse>(`/api/admin/knowledge/items/${it.id}`);
      setForm({ id: it.id, title: it.title, kind: it.kind, domainId: it.domainId ?? '', projectId: it.projectId ?? '', tags: it.tags.join(', '), content: d.content, file: null });
      setMessage(null);
    } catch (e) {
      setMessage({ kind: 'err', text: e instanceof Error ? e.message : '加载条目失败' });
    }
  }

  /** 保存手动条目：新建 POST / 编辑 PUT；选了文件走 multipart（服务端解析并脱敏为正文，标题留空取文件名），否则 JSON 直填正文；完成后刷新列表并关闭表单 */
  async function saveForm() {
    if (!form || saving) return;
    if (!form.title.trim() && !form.file) {
      setMessage({ kind: 'err', text: '请填写标题或选择文件' });
      return;
    }
    if (!form.file && !form.content.trim()) {
      setMessage({ kind: 'err', text: '正文不能为空，或改为上传文件' });
      return;
    }
    setSaving(true);
    setMessage(null);
    const url = form.id ? `/api/admin/knowledge/items/${form.id}` : '/api/admin/knowledge/items';
    const method = form.id ? 'PUT' : 'POST';
    const fields = { title: form.title.trim(), kind: form.kind, domainId: form.domainId, projectId: form.projectId, tags: form.tags };
    try {
      let r: MutationResponse;
      if (form.file) {
        const fd = new FormData();
        for (const [k, v] of Object.entries(fields)) fd.set(k, v);
        fd.set('file', form.file);
        r = await api<MutationResponse>(url, { method, body: fd });
      } else {
        r = await api<MutationResponse>(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...fields, domainId: fields.domainId || null, projectId: fields.projectId || null, tags: parseTags(fields.tags), content: form.content }) });
      }
      const redacted = r.redactCount ? `，已脱敏 ${r.redactCount} 处` : '';
      const scope = form.projectId ? `项目「${data?.projects.find((p) => p.id === form.projectId)?.name ?? form.projectId}」私有` : '全局共享';
      setMessage(withRerun({ kind: 'ok', text: `${form.id ? '已保存' : '已新建'}「${r.title}」（${scope}）：${r.chunks} 个分块${redacted}` }, r.retrievalEval));
      setForm(null);
      setDetail(null);
      setTick((t) => t + 1);
    } catch (e) {
      setMessage({ kind: 'err', text: e instanceof Error ? e.message : '保存失败' });
    } finally {
      setSaving(false);
    }
  }

  /** 删除手动条目（分块随之删除）：确认后 DELETE，完成后刷新列表 */
  async function removeManual(it: ItemRow) {
    if (!window.confirm(`删除手动条目「${it.title}」？分块随之删除，不可恢复。`)) return;
    setMessage(null);
    try {
      const r = await api<MutationResponse>(`/api/admin/knowledge/items/${it.id}`, { method: 'DELETE' });
      setMessage(withRerun({ kind: 'ok', text: `已删除「${it.title}」` }, r.retrievalEval));
      setDetail(null);
      setTick((t) => t + 1);
    } catch (e) {
      setMessage({ kind: 'err', text: e instanceof Error ? e.message : '删除失败' });
    }
  }

  const total = data?.total ?? 0;
  const allCount = Object.values(data?.counts ?? {}).reduce((s, n) => s + n, 0);
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + limit, total);

  return (
    <div>
      <PageHeader title="知识条目" subtitle="全部知识条目（方法论来自能力目录、案例 / 基准 / 行业来自知识库文件、项目资料来自上传文档，也可在此手动新建：直接粘贴正文或上传 md / txt / docx / pdf 解析入库，可选所属项目——选了项目则为项目私有、只在所属项目检索中命中，留空全局共享），按已保存的检索配置参与关键词检索；点击标题预览正文与分块，单条重建按来源重新解析并强制重建分块；手动条目可编辑 / 删除且不会因来源失效被清理，其它失效条目（来源已移除 / 资料已删除）在服务启动时自动清理，也可随时手动清理。" />
      <div className="toolbar mt-4">
        <input
          className="input w-64"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              setQuery(q.trim());
              setOffset(0);
            }
          }}
          placeholder="搜索标题 / 来源 / 标签"
        />
        <button type="button" className="btn btn-ghost" onClick={() => { setQuery(q.trim()); setOffset(0); }}>
          搜索
        </button>
        <select className="select w-auto" value={kind} onChange={(e) => { setKind(e.target.value); setOffset(0); }}>
          <option value="">全部类型（{allCount}）</option>
          {KINDS.map((k) => (
            <option key={k.key} value={k.key}>
              {k.label}（{data?.counts[k.key] ?? 0}）
            </option>
          ))}
        </select>
        <select className="select w-auto" value={limit} onChange={(e) => { setLimit(Number(e.target.value)); setOffset(0); }}>
          <option value={20}>每页 20 条</option>
          <option value={50}>每页 50 条</option>
          <option value={100}>每页 100 条</option>
        </select>
        <button type="button" className="btn btn-ghost" onClick={() => setTick((t) => t + 1)}>
          <RefreshCw size={14} />
          刷新
        </button>
        <button type="button" className="btn btn-primary" title="手动录入案例 / 基准 / 行业 / 方法论条目（粘贴正文或上传文件解析；可设为项目私有）" onClick={() => { setForm(emptyForm()); setMessage(null); }}>
          <Plus size={14} />
          新建知识条目
        </button>
        <button type="button" className="btn btn-ghost" disabled={pruning} title="删除来源已失效（Skill / 知识库文件已移除、资料已删除）的知识条目，分块随之删除" onClick={() => void pruneStale()}>
          {pruning ? '清理中…' : '清理失效条目'}
        </button>
      </div>

      {form ? (
        <div className="card mt-4 space-y-2 text-sm">
          <div className="font-medium text-slate-800">{form.id ? '编辑手动条目' : '新建知识条目'}</div>
          <div className="grid gap-2 md:grid-cols-4">
            <input className="input" value={form.title} maxLength={200} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="标题（参与检索计分；上传文件时可留空，取文件名）" />
            <select className="select" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              {MANUAL_KINDS.map((k) => (
                <option key={k.key} value={k.key}>
                  {k.label}
                </option>
              ))}
            </select>
            <select className="select" value={form.domainId} onChange={(e) => setForm({ ...form, domainId: e.target.value })}>
              <option value="">不归属主题域</option>
              {(data?.domains ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <select className="select" value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })} title="选择项目后该条目为项目私有，只在所属项目的检索中命中；留空则全局共享">
              <option value="">全局共享（不属于项目）</option>
              {(data?.projects ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <input className="input" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="标签（逗号分隔）" />
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span>或上传文件作为正文（md / txt / docx / pdf，服务端解析并脱敏，最大 20MB）：</span>
            <input type="file" accept=".md,.txt,.docx,.pdf" onChange={(e) => setForm({ ...form, file: e.target.files?.[0] ?? null })} />
            {form.file ? (
              <button type="button" className="btn btn-ghost" onClick={() => setForm({ ...form, file: null })}>
                移除文件
              </button>
            ) : null}
          </div>
          <textarea className="input min-h-40 font-mono" rows={8} disabled={!!form.file} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} placeholder={form.file ? `已选择文件「${form.file.name}」，保存时由服务端解析为正文；正文框不可同时填写` : '正文（Markdown；入库后按分块参与检索）'} />
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary" disabled={saving || (!form.title.trim() && !form.file) || (!form.file && !form.content.trim())} onClick={() => void saveForm()}>
              {saving ? '保存中…' : '保存'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setForm(null)}>
              取消
            </button>
          </div>
        </div>
      ) : null}

      {error ? <p className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      {message ? <p className={'mt-3 rounded border px-3 py-2 text-sm ' + (message.kind === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-red-200 bg-red-50 text-red-700')}>{message.text}</p> : null}

      <div className="card mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="px-3 py-2 font-medium">类型</th>
              <th className="px-3 py-2 font-medium">标题</th>
              <th className="px-3 py-2 font-medium">来源</th>
              <th className="px-3 py-2 font-medium">主题域</th>
              <th className="px-3 py-2 font-medium">分块</th>
              <th className="px-3 py-2 font-medium">所属项目</th>
              <th className="px-3 py-2 font-medium">入库时间</th>
              <th className="px-3 py-2 font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            {data === null ? (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                  加载中…
                </td>
              </tr>
            ) : data.items.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                  暂无知识条目
                </td>
              </tr>
            ) : (
              data.items.map((it) => (
                <Fragment key={it.id}>
                  <tr className="border-t border-slate-100 align-top hover:bg-slate-50">
                    <td className="whitespace-nowrap px-3 py-2">
                      <span className={'badge ' + (kindOf(it.kind)?.badge ?? 'bg-slate-100 text-slate-700')}>{kindOf(it.kind)?.label ?? it.kind}</span>
                    </td>
                    <td className="max-w-md px-3 py-2">
                      <button type="button" className="text-left text-slate-800 hover:underline" title="查看正文与分块" onClick={() => void toggleDetail(it)}>
                        {it.title}
                      </button>
                      {it.tags.length ? <div className="mt-0.5 flex flex-wrap gap-1">{it.tags.map((t) => <span key={t} className="badge bg-slate-50 text-slate-500">{t}</span>)}</div> : null}
                    </td>
                    <td className="max-w-xs break-all px-3 py-2 font-mono text-xs text-slate-500" title={it.source}>{isManual(it.source) ? <span className="font-sans text-slate-600">手动录入</span> : it.source}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-600">{it.domainName ?? '—'}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-600">{it.chunks}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-600">{it.projectName ?? '—'}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-500">{new Date(it.createdAt).toLocaleString('zh-CN', { hour12: false })}</td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <button type="button" className="btn btn-ghost" disabled={rebuilding !== null} title={isManual(it.source) ? '按已保存的正文重新分块' : '按来源重新解析并强制重建分块'} onClick={() => void rebuild(it)}>
                        {rebuilding === it.id ? '重建中…' : '重建'}
                      </button>
                      {isManual(it.source) ? (
                        <>
                          <button type="button" className="btn btn-ghost" title="编辑标题 / 类型 / 主题域 / 标签 / 正文" onClick={() => void openEdit(it)}>
                            <Pencil size={14} />
                            编辑
                          </button>
                          <button type="button" className="btn btn-ghost" title="删除该手动条目（分块随之删除）" onClick={() => void removeManual(it)}>
                            <Trash2 size={14} />
                            删除
                          </button>
                        </>
                      ) : null}
                    </td>
                  </tr>
                  {detail?.id === it.id ? (
                    <tr className="border-t border-slate-100 bg-slate-50/60">
                      <td colSpan={8} className="px-3 py-2">
                        {detail.error ? (
                          <span className="text-sm text-red-700">{detail.error}</span>
                        ) : !detail.data ? (
                          <span className="text-xs text-slate-500">加载中…</span>
                        ) : (
                          <div className="space-y-2 text-xs text-slate-600">
                            <div>
                              正文 {detail.data.item.contentLength} 字符 · 哈希 <span className="font-mono">{detail.data.item.contentHash.slice(0, 12)}</span> · {detail.data.chunks.length} 个分块
                            </div>
                            <ol className="space-y-1">
                              {detail.data.chunks.map((c) => (
                                <ChunkRow key={c.id} chunk={c} />
                              ))}
                            </ol>
                          </div>
                        )}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
        <span>
          第 {from}–{to} 条，共 {total} 条
        </span>
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>
            上一页
          </button>
          <button type="button" className="btn btn-ghost" disabled={offset + limit >= total} onClick={() => setOffset(offset + limit)}>
            下一页
          </button>
        </div>
      </div>
    </div>
  );
}

/** 单个分块：序号 + 字数 + 正文；长分块默认折叠为两行，可展开 */
function ChunkRow({ chunk }: { chunk: DetailChunk }) {
  const [expanded, setExpanded] = useState(false);
  const long = chunk.text.length > CHUNK_PREVIEW_CHARS;
  return (
    <li className="flex items-start gap-2">
      <span className="w-10 shrink-0 font-mono text-slate-400">#{chunk.seq}</span>
      <span className="w-14 shrink-0 text-slate-400">{chunk.text.length} 字</span>
      <span className={'min-w-0 flex-1 whitespace-pre-wrap break-words font-mono ' + (long && !expanded ? 'line-clamp-2' : '')}>{chunk.text}</span>
      {long ? (
        <button type="button" className="btn btn-ghost shrink-0" onClick={() => setExpanded((v) => !v)}>
          {expanded ? '收起' : '展开'}
        </button>
      ) : null}
    </li>
  );
}

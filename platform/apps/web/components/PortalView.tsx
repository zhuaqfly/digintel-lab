'use client';

// 客户门户视图：客户视角的简洁布局（不含内部导航）；项目卡片、阶段进度、已审批交付物确认与资料上传
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';

export const PORTAL_STAGE_LABEL: Record<string, string> = { pending: '未开始', active: '进行中', done: '已完成', skipped: '已跳过' };

export interface PortalProjectCard {
  id: string;
  name: string;
  typeName: string;
  status: string;
  currentStageKey: string | null;
  currentStageName: string;
  openTasks: number;
  /** 服务端为 Date，经 RSC 序列化后为 ISO 字符串 */
  updatedAt: Date | string;
}

export interface PortalArtifact {
  id: string;
  title: string;
  kind: string;
  version: number;
  status: string;
  reviewedAt: Date | string | null;
  clientConfirmedAt: Date | string | null;
}

export interface PortalDetail {
  project: { id: string; name: string; typeName: string; status: string; currentStageKey: string | null; clientProfile: unknown };
  stages: { stageKey: string; name: string; position: number; status: string; doneAt: Date | string | null }[];
  artifacts: PortalArtifact[];
  documents: { id: string; name: string; size: number; parseStatus: string; createdAt: Date | string }[];
}

const PROJECT_STATUS: Record<string, string> = { draft: '未启动', active: '进行中', closed: '已结项' };
const PARSE_STATUS: Record<string, string> = { none: '未解析', pending: '解析中', done: '已解析', failed: '解析失败' };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? `请求失败 ${res.status}`);
  return data as T;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1_024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
const isoDate = (v: Date | string) => new Date(v).toLocaleDateString('zh-CN');

export function PortalView({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <div className="text-[11px] uppercase tracking-wide text-blue-700">客户门户</div>
          <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
        </div>
      </div>
      {children}
    </div>
  );
}

export function PortalHome({ projects }: { projects: PortalProjectCard[] }) {
  if (!projects.length) return <div className="card p-10 text-center text-sm text-slate-500">您尚未被添加为任何项目的客户对接人，请联系项目经理。</div>;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {projects.map((p) => (
        <Link key={p.id} href={`/portal/projects/${p.id}`} className="card p-4 hover:border-blue-300">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-sm font-medium text-slate-800">{p.name}</div>
              <div className="mt-0.5 text-xs text-slate-500">{p.typeName}</div>
            </div>
            <span className="badge bg-blue-50 text-blue-700">{PROJECT_STATUS[p.status] ?? p.status}</span>
          </div>
          <div className="mt-3 flex items-center gap-4 text-xs text-slate-500">
            <span>当前阶段：{p.currentStageName || p.currentStageKey || '—'}</span>
            <span>进行中任务：{p.openTasks}</span>
          </div>
        </Link>
      ))}
    </div>
  );
}

export function PortalProjectPanel({ detail: initial }: { detail: PortalDetail }) {
  const [detail, setDetail] = useState(initial);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => setDetail(initial), [initial]);

  async function confirm(artifact: PortalArtifact) {
    setBusy(true);
    setError('');
    try {
      await api(`/api/portal/artifacts/${artifact.id}/confirm`, { method: 'POST' });
      const d = await api<PortalDetail>(`/api/portal/projects/${detail.project.id}`);
      setDetail(d);
      setMsg(`已确认收到「${artifact.title}」`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '确认失败');
    } finally {
      setBusy(false);
    }
  }

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError('');
    setMsg('');
    try {
      const form = new FormData();
      for (const f of files) form.append('files', f);
      await api(`/api/portal/projects/${detail.project.id}/documents`, { method: 'POST', body: form });
      const d = await api<PortalDetail>(`/api/portal/projects/${detail.project.id}`);
      setDetail(d);
      setMsg(`已上传 ${files.length} 个文件`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '上传失败');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const profile = (detail.project.clientProfile ?? {}) as Record<string, unknown>;
  const doneCount = detail.stages.filter((s) => s.status === 'done').length;

  return (
    <div className="space-y-4">
      {error ? <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      {msg ? <p className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{msg}</p> : null}

      <section className="card p-4">
        <h2 className="text-sm font-semibold text-slate-800">项目信息</h2>
        <dl className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-600 md:grid-cols-4">
          <div><dt className="text-slate-400">项目</dt><dd>{detail.project.name}</dd></div>
          <div><dt className="text-slate-400">类型</dt><dd>{detail.project.typeName}</dd></div>
          <div><dt className="text-slate-400">状态</dt><dd>{PROJECT_STATUS[detail.project.status] ?? detail.project.status}</dd></div>
          <div><dt className="text-slate-400">当前阶段</dt><dd>{detail.stages.find((s) => s.stageKey === detail.project.currentStageKey)?.name ?? '—'}</dd></div>
          {typeof profile.client === 'string' ? <div><dt className="text-slate-400">客户</dt><dd>{profile.client}</dd></div> : null}
          {typeof profile.industry === 'string' ? <div><dt className="text-slate-400">行业</dt><dd>{profile.industry}</dd></div> : null}
        </dl>
      </section>

      <section className="card p-4">
        <h2 className="text-sm font-semibold text-slate-800">阶段进度 <span className="font-normal text-slate-400">（{doneCount}/{detail.stages.length}）</span></h2>
        <ol className="mt-3 grid gap-2 md:grid-cols-4">
          {detail.stages.map((s) => (
            <li key={s.stageKey} className={`rounded border px-3 py-2 text-xs ${s.status === 'done' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : s.status === 'active' ? 'border-blue-300 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-500'}`}>
              <div className="font-medium">{s.position}. {s.name}</div>
              <div className="mt-0.5 opacity-80">{PORTAL_STAGE_LABEL[s.status] ?? s.status}{s.doneAt ? ` · ${isoDate(s.doneAt)}` : ''}</div>
            </li>
          ))}
        </ol>
      </section>

      <section className="card p-4">
        <h2 className="text-sm font-semibold text-slate-800">交付物 <span className="font-normal text-slate-400">（仅展示已审批）</span></h2>
        {detail.artifacts.length === 0 ? <p className="mt-2 text-xs text-slate-400">暂无已审批的交付物</p> : null}
        <ul className="mt-2 space-y-2">
          {detail.artifacts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 px-3 py-2 text-xs">
              <div>
                <span className="font-medium text-slate-800">{a.title}</span>
                <span className="ml-2 text-slate-400">v{a.version}</span>
                <span className="ml-2 text-slate-400">审批于 {a.reviewedAt ? isoDate(a.reviewedAt) : '—'}</span>
                {a.clientConfirmedAt ? <span className="badge ml-2 bg-emerald-50 text-emerald-700">已确认 {isoDate(a.clientConfirmedAt)}</span> : null}
              </div>
              <div className="flex gap-1">
                <a className="btn btn-ghost" href={`/api/artifacts/${a.id}/download?format=markdown`}>Markdown</a>
                <a className="btn btn-ghost" href={`/api/artifacts/${a.id}/download?format=docx`}>Word</a>
                {a.clientConfirmedAt ? null : <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void confirm(a)}>确认收到</button>}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="card p-4">
        <h2 className="text-sm font-semibold text-slate-800">项目资料</h2>
        <div className="mt-2 flex items-center gap-2 text-xs">
          <input ref={fileRef} type="file" multiple className="text-xs" onChange={(e) => void upload(e.target.files)} disabled={busy} />
          <span className="text-slate-400">支持文档 / 表格 / 演示文稿等，单个文件 ≤ 20MB；上传后自动解析供项目团队使用</span>
        </div>
        <ul className="mt-3 divide-y divide-slate-100">
          {detail.documents.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between py-1 text-xs text-slate-600">
              <span>{d.name}</span>
              <span className="flex gap-3 text-slate-400">
                <span>{formatBytes(d.size)}</span>
                <span>{PARSE_STATUS[d.parseStatus] ?? d.parseStatus}</span>
                <span>{isoDate(d.createdAt)}</span>
              </span>
            </li>
          ))}
          {detail.documents.length === 0 ? <li className="py-1 text-xs text-slate-400">暂无资料</li> : null}
        </ul>
      </section>
    </div>
  );
}

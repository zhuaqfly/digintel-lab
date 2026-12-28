'use client';

// 系统概览：运行环境 / 模型配置状态 / 能力目录 / 业务计数 / 最近审计
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/shell/PageHeader';

interface Overview {
  version: string;
  nodeEnv: string;
  db: { ok: boolean };
  llm: { provider: string; model: string; baseUrl: string | null; apiKey: string; apiKeySet: boolean; embeddingModel: string | null };
  registry: { projectTypes: number; skills: number; agents: number };
  counts: { users: number; tenants: number; projects: number };
  recentAudit: { id: string; action: string; target: string; userName: string | null; createdAt: string }[];
}

const fmt = (v: string) => new Date(v).toLocaleString('zh-CN', { hour12: false });

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-slate-900">{value}</div>
      {hint ? <div className="mt-1 truncate text-xs text-slate-400">{hint}</div> : null}
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span>{k}</span>
      <span className="truncate text-slate-800">{v}</span>
    </div>
  );
}

export default function AdminOverviewPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/admin/overview')
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body?.error?.message ?? `请求失败 ${r.status}`);
        return body as Overview;
      })
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : '加载失败'));
  }, []);

  if (error) return <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-slate-500">加载中…</p>;

  return (
    <div>
      <PageHeader
        title="系统概览"
        subtitle={
          <>
            版本 {data.version} · 运行环境 {data.nodeEnv} ·{' '}
            <a href="/admin/settings" className="text-blue-700 hover:underline">
              系统配置
            </a>
          </>
        }
      />

      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="用户 / 租户 / 项目" value={`${data.counts.users} / ${data.counts.tenants} / ${data.counts.projects}`} />
        <Stat label="能力目录" value={`${data.registry.projectTypes} / ${data.registry.skills} / ${data.registry.agents}`} hint="项目类型 / Skill / Agent" />
        <Stat label="数据库" value={data.db.ok ? '正常' : '不可用'} hint={data.db.ok ? undefined : '请检查 DATABASE_URL 与容器状态'} />
        <Stat label="模型网关" value={data.llm.provider === 'mock' ? 'mock' : data.llm.model} hint={data.llm.provider === 'mock' ? '未接入真实模型' : `${data.llm.baseUrl ?? '—'} · 密钥 ${data.llm.apiKey || '未配置'}`} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="card p-4">
          <div className="text-sm font-medium text-slate-800">最近操作（审计）</div>
          <ul className="mt-2 divide-y divide-slate-100 text-xs">
            {data.recentAudit.map((a) => (
              <li key={a.id} className="flex items-center gap-2 py-1.5">
                <span className="shrink-0 text-slate-400">{fmt(a.createdAt)}</span>
                <span className="shrink-0 text-slate-700">{a.userName ?? '系统'}</span>
                <code className="shrink-0 rounded bg-slate-100 px-1 text-[11px] text-slate-600">{a.action}</code>
                <span className="truncate text-slate-500">{a.target}</span>
              </li>
            ))}
            {data.recentAudit.length === 0 ? <li className="py-1.5 text-slate-400">暂无记录</li> : null}
          </ul>
          <a href="/admin/audit" className="mt-2 inline-block text-xs text-blue-700 hover:underline">
            查看全部审计日志 →
          </a>
        </div>
        <div className="card h-fit p-4 text-xs">
          <div className="font-medium text-slate-800">模型配置</div>
          <div className="mt-2 space-y-1 text-slate-600">
            <Row k="供应商" v={data.llm.provider} />
            <Row k="模型" v={data.llm.model} />
            <Row k="Base URL" v={data.llm.baseUrl ?? '—'} />
            <Row k="API Key" v={data.llm.apiKeySet ? data.llm.apiKey : '未配置'} />
            <Row k="Embedding 模型" v={data.llm.embeddingModel ?? '—'} />
          </div>
        </div>
      </div>
    </div>
  );
}

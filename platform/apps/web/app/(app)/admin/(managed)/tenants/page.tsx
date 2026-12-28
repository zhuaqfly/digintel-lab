'use client';

// 租户管理：单库 tenantId 行级隔离；新建 / 改名 / 停用租户（用户归属调整在「用户管理」中完成）
import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '@/components/shell/PageHeader';
import Link from 'next/link';

interface TenantRow {
  id: string;
  name: string;
  status: 'active' | 'suspended';
  userCount: number;
  projectCount: number;
  createdAt: string;
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? `请求失败 ${res.status}`);
  return data as T;
}

export default function TenantsPage() {
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [newName, setNewName] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const data = await api<{ tenants: TenantRow[] }>('/api/admin/tenants');
    setTenants(data.tenants);
    setNames(Object.fromEntries(data.tenants.map((t) => [t.id, t.name])));
  }, []);

  useEffect(() => {
    void load().catch((e) => setError(e instanceof Error ? e.message : '加载失败'));
  }, [load]);

  async function act(key: string, url: string, method: 'POST' | 'PATCH', body: unknown, done: string, after?: () => void) {
    if (busy) return;
    setBusy(key);
    setError('');
    setNotice('');
    try {
      await api(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      setNotice(done);
      after?.();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy('');
    }
  }

  return (
    <div>
      <PageHeader
        title="租户管理"
        subtitle={
          <>
            单库多租户：用户与项目携带 tenantId，非管理员仅能访问本租户数据，管理员可跨租户。停用的租户下所有用户接口统一返回 403 TENANT_SUSPENDED（管理员不受影响）。用户的创建与归属调整请前往
            <Link href="/admin/users" className="ml-1 text-blue-700 hover:underline">用户管理</Link>。
          </>
        }
      />
      {error ? <p className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      {notice ? <p className="mt-3 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{notice}</p> : null}

      <div className="card mt-4 flex flex-wrap items-end gap-2 p-3">
        <div className="w-64 max-w-full">
          <div className="label">新建租户</div>
          <input className="input" placeholder="租户名称" value={newName} maxLength={50} onChange={(e) => setNewName(e.target.value)} />
        </div>
        <button type="button" className="btn btn-primary" disabled={!!busy || !newName.trim()} onClick={() => void act('tenant:create', '/api/admin/tenants', 'POST', { name: newName.trim() }, `租户「${newName.trim()}」已创建`).then(() => setNewName(''))}>
          新建
        </button>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {tenants.map((t) => {
          const suspended = t.status === 'suspended';
          return (
            <div key={t.id} className="card p-3 text-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <input className="input w-40 py-1 text-sm font-semibold text-slate-800" value={names[t.id] ?? t.name} disabled={!!busy} onChange={(e) => setNames({ ...names, [t.id]: e.target.value })} />
                  {names[t.id] !== t.name && names[t.id]?.trim() ? (
                    <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => void act(`${t.id}:rename`, `/api/admin/tenants/${t.id}`, 'PATCH', { name: names[t.id].trim() }, '租户已改名')}>保存</button>
                  ) : null}
                  <span className={`badge ${suspended ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>{suspended ? '已停用' : '启用中'}</span>
                </div>
                <button type="button" className={`btn ${suspended ? 'btn-primary' : 'btn-danger'}`} disabled={!!busy} onClick={() => void act(`${t.id}:status`, `/api/admin/tenants/${t.id}`, 'PATCH', { status: suspended ? 'active' : 'suspended' }, suspended ? `租户「${t.name}」已启用` : `租户「${t.name}」已停用`)}>
                  {suspended ? '启用' : '停用'}
                </button>
              </div>
              <div className="mt-2 text-slate-500">
                <Link href={`/admin/users?tenantId=${t.id}`} className="text-blue-700 hover:underline">用户 {t.userCount}</Link> · 项目 {t.projectCount} · <span className="text-slate-400">{t.id.slice(0, 8)}</span>
              </div>
            </div>
          );
        })}
        {tenants.length === 0 ? <p className="text-xs text-slate-400">尚无租户</p> : null}
      </div>
    </div>
  );
}

'use client';

// 用户管理：筛选 / 新建 / 改名 / 重置密码 / 启停 / 分配租户 / 设管理员（仅管理员可见，守卫在 (app)/admin/layout）
import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '@/components/shell/PageHeader';
import Link from 'next/link';

interface UserRow {
  id: string;
  email: string;
  name: string;
  isAdmin: boolean;
  disabled: boolean;
  tenantId: string | null;
  tenantName: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}
interface TenantRow {
  id: string;
  name: string;
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? `请求失败 ${res.status}`);
  return data as T;
}

const EMPTY_FORM = { name: '', email: '', password: '', tenantId: '', isAdmin: false };
const fmt = (v: string | null) => (v ? new Date(v).toLocaleString('zh-CN', { hour12: false }) : '—');

export default function UsersPage() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [tenantId, setTenantId] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (tenantId) params.set('tenantId', tenantId);
    if (query) params.set('q', query);
    const data = await api<{ users: UserRow[]; total: number }>(`/api/admin/users?${params.toString()}`);
    setUsers(data.users);
  }, [tenantId, query]);

  useEffect(() => {
    api<{ tenants: TenantRow[] }>('/api/admin/tenants')
      .then((d) => setTenants(d.tenants))
      .catch(() => setTenants([]));
    // 支持 /admin/users?tenantId= 预选
    const preselect = new URLSearchParams(window.location.search).get('tenantId');
    if (preselect) setTenantId(preselect);
  }, []);

  useEffect(() => {
    void load().catch((e) => setError(e instanceof Error ? e.message : '加载失败'));
  }, [load]);

  useEffect(() => {
    setNames(Object.fromEntries(users.map((u) => [u.id, u.name])));
  }, [users]);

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

  const patch = (u: UserRow, body: Record<string, unknown>, done: string, after?: () => void) => void act(`user:${u.id}`, `/api/admin/users/${u.id}`, 'PATCH', body, done, after);

  return (
    <div>
      <PageHeader title="用户管理" subtitle="停用的用户立即失效（已登录会话下次请求即被拒绝）；管理员可跨租户，普通用户仅访问本租户数据。" />
      {error ? <p className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      {notice ? <p className="mt-3 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{notice}</p> : null}

      <div className="card mt-4 p-3">
        <div className="label">新建用户</div>
        <div className="mt-1 grid gap-2 md:grid-cols-6">
          <input className="input" placeholder="姓名" value={form.name} maxLength={50} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="input" placeholder="邮箱" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <input className="input" placeholder="初始密码（≥6 位）" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          <select className="select" value={form.tenantId} onChange={(e) => setForm({ ...form, tenantId: e.target.value })}>
            <option value="">无租户</option>
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <label className="flex items-center gap-1 text-xs text-slate-600">
            <input type="checkbox" checked={form.isAdmin} onChange={(e) => setForm({ ...form, isAdmin: e.target.checked })} />
            设为管理员
          </label>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!!busy || !form.name.trim() || !form.email.trim() || form.password.length < 6}
            onClick={() => void act('user:create', '/api/admin/users', 'POST', { name: form.name.trim(), email: form.email.trim(), password: form.password, tenantId: form.tenantId || undefined, isAdmin: form.isAdmin }, `用户 ${form.email.trim()} 已创建`, () => setForm(EMPTY_FORM))}
          >
            创建
          </button>
        </div>
      </div>

      <div className="toolbar mt-4">
        <select className="select w-auto" value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
          <option value="">全部租户</option>
          {tenants.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </select>
        <input className="search" placeholder="姓名 / 邮箱" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setQuery(q.trim())} />
        <button type="button" className="btn btn-primary" onClick={() => setQuery(q.trim())}>查询</button>
        <span className="text-xs text-slate-400">{users.length} 个用户</span>
      </div>

      <table className="card mt-3 w-full border-collapse text-xs">
        <thead>
          <tr className="bg-slate-50 text-left text-slate-500">
            <th className="border-b border-slate-200 px-3 py-2">用户</th>
            <th className="border-b border-slate-200 px-3 py-2">租户</th>
            <th className="border-b border-slate-200 px-3 py-2">管理员</th>
            <th className="border-b border-slate-200 px-3 py-2">状态</th>
            <th className="border-b border-slate-200 px-3 py-2">最近登录</th>
            <th className="border-b border-slate-200 px-3 py-2">操作</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id} className="align-middle">
              <td className="border-b border-slate-100 px-3 py-2">
                <div className="flex items-center gap-1">
                  <input className="input w-32 py-1" value={names[u.id] ?? u.name} disabled={!!busy} onChange={(e) => setNames({ ...names, [u.id]: e.target.value })} />
                  {names[u.id] !== u.name && names[u.id]?.trim() ? (
                    <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => void patch(u, { name: names[u.id].trim() }, '姓名已更新')}>保存</button>
                  ) : null}
                </div>
                <div className="mt-0.5 text-slate-500">{u.email}</div>
              </td>
              <td className="border-b border-slate-100 px-3 py-2">
                <select className="select py-1" value={u.tenantId ?? ''} disabled={!!busy} onChange={(e) => void patch(u, { tenantId: e.target.value || null }, '租户已更新')}>
                  <option value="">无租户</option>
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </td>
              <td className="whitespace-nowrap border-b border-slate-100 px-3 py-2">
                <input type="checkbox" checked={u.isAdmin} disabled={!!busy} onChange={(e) => void patch(u, { isAdmin: e.target.checked }, e.target.checked ? '已设为管理员' : '已撤销管理员')} />
              </td>
              <td className="whitespace-nowrap border-b border-slate-100 px-3 py-2">
                <span className={`badge ${u.disabled ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>{u.disabled ? '已停用' : '启用中'}</span>
              </td>
              <td className="whitespace-nowrap border-b border-slate-100 px-2 py-2 text-slate-500">{fmt(u.lastLoginAt)}</td>
              <td className="whitespace-nowrap border-b border-slate-100 px-3 py-2">
                <div className="flex flex-wrap gap-1">
                  <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => {
                    const password = window.prompt(`为 ${u.email} 设置新密码（≥6 位）`);
                    if (password) void patch(u, { password }, '密码已重置');
                  }}>重置密码</button>
                  <button type="button" className={`btn btn-sm ${u.disabled ? 'btn-primary' : 'btn-danger'}`} disabled={!!busy} onClick={() => void patch(u, { disabled: !u.disabled }, u.disabled ? '用户已启用' : '用户已停用')}>
                    {u.disabled ? '启用' : '停用'}
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {users.length === 0 ? <p className="mt-3 text-xs text-slate-400">没有符合条件的用户</p> : null}
      <p className="mt-3 text-xs text-slate-400">租户的新建 / 停用请前往 <Link href="/admin/tenants" className="text-blue-700 hover:underline">租户管理</Link>。</p>
    </div>
  );
}

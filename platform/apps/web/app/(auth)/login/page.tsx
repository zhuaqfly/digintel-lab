'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Notice } from '@/components/ui';

// 登录页：品牌标识居中 + 卡片表单；仅客户对接人进入客户门户，其余进入项目列表
export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('admin@digintel.local');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? '登录失败');
      const me = await fetch('/api/auth/me').then((r) => (r.ok ? r.json() : null)).catch(() => null);
      router.push(me?.portalOnly ? '/portal' : '/projects');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-slate-100 px-4 py-10">
      {/* 背景装饰：两团柔和的品牌色光晕 */}
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute -top-48 left-1/2 h-[520px] w-[760px] -translate-x-1/2 rounded-full bg-blue-500/15 blur-3xl" />
        <div className="absolute -bottom-40 right-[-10%] h-[400px] w-[560px] rounded-full bg-indigo-500/10 blur-3xl" />
      </div>

      <div className="relative w-full max-w-[400px]">
        <div className="mb-8 flex flex-col items-center text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 text-xl font-bold text-white shadow-lg shadow-blue-600/30">智</span>
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-slate-900">数智化咨询智能体平台</h1>
          <p className="mt-1 text-sm text-slate-500">咨询专家工作台 · 登录以继续</p>
        </div>

        <div className="card p-8 shadow-xl shadow-slate-900/5">
          <form onSubmit={onSubmit} className="space-y-5">
            <div>
              <label className="label" htmlFor="email">
                邮箱
              </label>
              <input id="email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" placeholder="name@company.com" />
            </div>
            <div>
              <label className="label" htmlFor="password">
                密码
              </label>
              <input id="password" className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" placeholder="请输入密码" />
            </div>
            {error ? <Notice kind="err">{error}</Notice> : null}
            <button className="btn btn-primary w-full" type="submit" disabled={loading}>
              {loading ? <Loader2 size={16} className="animate-spin" /> : null}
              {loading ? '登录中…' : '登录'}
            </button>
          </form>
        </div>

        <p className="mt-6 text-center text-xs text-slate-400">初始管理员：admin@digintel.local / admin123（可通过 db:seed 的 SEED_ADMIN_* 覆盖）</p>
      </div>
    </div>
  );
}

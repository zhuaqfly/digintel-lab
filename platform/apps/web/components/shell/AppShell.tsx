'use client';

// 应用框架：深色左侧菜单（可折叠 / 移动端抽屉）+ 顶栏（面包屑 / 用户菜单）+ 内容区
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronsLeft, ChevronsRight, LogOut, Menu, X } from 'lucide-react';
import { breadcrumbFor, isNavItemActive, type NavGroup } from '@/lib/nav';
import { cx } from '@/lib/cx';
import { NAV_ICONS } from './nav-icons';

const COLLAPSE_KEY = 'dintel.sidebar.collapsed';

export interface ShellUser {
  name: string;
  email: string;
  isAdmin: boolean;
}

export function AppShell({ user, nav, children }: { user: ShellUser; nav: NavGroup[]; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  // localStorage 在客户端读取，避免与服务端渲染不一致
  useEffect(() => {
    setCollapsed(localStorage.getItem(COLLAPSE_KEY) === '1');
  }, []);
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const toggleCollapsed = () =>
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1');
      return !c;
    });

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  };

  const crumbs = breadcrumbFor(pathname, nav);

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50">
      {mobileOpen ? <div className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden" onClick={() => setMobileOpen(false)} /> : null}

      <aside
        className={cx(
          'fixed inset-y-0 left-0 z-40 flex w-60 flex-col bg-slate-900 text-slate-300 transition-[width,transform] duration-200 lg:static lg:translate-x-0',
          collapsed && 'lg:w-14',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className={cx('flex h-12 shrink-0 items-center border-b border-slate-800', collapsed ? 'justify-center gap-0 px-0' : 'gap-2 px-4')}>
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-blue-600 text-xs font-bold text-white">智</span>
          {collapsed ? null : <span className="truncate text-sm font-semibold text-white">数智化咨询智能体平台</span>}
          <button type="button" className="ml-auto rounded p-1 text-slate-400 hover:text-white lg:hidden" onClick={() => setMobileOpen(false)} aria-label="关闭菜单">
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-2">
          {nav.map((g, gi) => (
            <div key={g.label}>
              {collapsed ? (
                gi > 0 ? <div className="mx-3 my-2 border-t border-slate-800" /> : null
              ) : (
                <div className="px-4 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-slate-500">{g.label}</div>
              )}
              {g.items.map((it) => {
                const Icon = NAV_ICONS[it.icon];
                const active = isNavItemActive(pathname, it.href);
                return (
                  <Link
                    key={it.href}
                    href={it.href}
                    title={collapsed ? it.label : undefined}
                    className={cx(
                      'mx-2 my-0.5 flex h-9 items-center gap-3 rounded-md px-3 text-sm',
                      collapsed && 'justify-center px-0',
                      active ? 'bg-slate-800 text-white' : 'text-slate-300 hover:bg-slate-800/60 hover:text-white',
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {collapsed ? null : <span className="truncate">{it.label}</span>}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <button type="button" onClick={toggleCollapsed} className="hidden h-10 shrink-0 items-center justify-center border-t border-slate-800 text-slate-500 hover:text-white lg:flex" aria-label={collapsed ? '展开菜单' : '折叠菜单'}>
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
        </button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4">
          <button type="button" className="rounded p-1 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="打开菜单">
            <Menu className="h-5 w-5" />
          </button>
          <ol className="flex min-w-0 items-center gap-1.5 text-sm">
            {crumbs.map((c, i) => (
              <li key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1.5">
                {i > 0 ? <span className="text-slate-300">/</span> : null}
                {c.href ? (
                  <Link href={c.href} className="truncate text-slate-500 hover:text-blue-700">
                    {c.label}
                  </Link>
                ) : (
                  <span className={cx('truncate', i === 0 ? 'text-slate-400' : 'font-medium text-slate-800')}>{c.label}</span>
                )}
              </li>
            ))}
          </ol>
          <div className="ml-auto flex shrink-0 items-center gap-3">
            {user.isAdmin ? <span className="badge bg-amber-100 text-amber-800">管理员</span> : null}
            <div className="hidden text-right text-xs leading-tight sm:block">
              <div className="text-slate-800">{user.name}</div>
              <div className="text-slate-400">{user.email}</div>
            </div>
            <button type="button" onClick={() => void logout()} className="btn btn-ghost btn-sm">
              <LogOut className="h-3.5 w-3.5" />
              退出
            </button>
          </div>
        </header>
        <main className="min-w-0 flex-1 overflow-y-auto p-6">{children}</main>
      </div>
    </div>
  );
}

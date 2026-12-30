'use client';

// 应用框架：深色左侧菜单（可折叠 / 移动端抽屉）+ 顶栏（面包屑 / 用户头像与菜单）+ 内容区
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronRight, ChevronsLeft, ChevronsRight, LogOut, Menu, User, X } from 'lucide-react';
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
    <div className="flex h-screen overflow-hidden bg-[var(--app-bg)]">
      {mobileOpen ? <div className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden" onClick={() => setMobileOpen(false)} /> : null}

      <aside
        className={cx(
          'fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-slate-800 bg-slate-900 text-slate-300 transition-[width,transform] duration-200 lg:static lg:translate-x-0',
          collapsed && 'lg:w-14',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className={cx('flex h-14 shrink-0 items-center border-b border-white/[0.06]', collapsed ? 'justify-center px-0' : 'gap-2.5 px-4')}>
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-sm font-bold text-white shadow-lg shadow-blue-900/40">智</span>
          {collapsed ? null : <span className="truncate text-[15px] font-semibold tracking-tight text-white">数智化咨询智能体平台</span>}
          <button type="button" className="ml-auto rounded p-1 text-slate-400 hover:text-white lg:hidden" onClick={() => setMobileOpen(false)} aria-label="关闭菜单">
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 py-3">
          {nav.map((g, gi) => (
            <div key={g.label} className={gi > 0 ? 'mt-4' : ''}>
              {collapsed ? (
                gi > 0 ? <div className="mx-2 mb-3 border-t border-white/[0.08]" /> : null
              ) : (
                <div className="px-3 pb-1.5 text-[11px] font-semibold tracking-wider text-slate-500">{g.label}</div>
              )}
              {g.items.map((it) => {
                const Icon = NAV_ICONS[it.icon];
                const active = isNavItemActive(pathname, it.href);
                return (
                  <Link
                    key={it.href}
                    href={it.href}
                    title={collapsed ? it.label : undefined}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'relative my-0.5 flex h-9 items-center gap-2.5 rounded-lg px-3 text-[13px] font-medium transition',
                      collapsed && 'justify-center px-0',
                      active ? 'bg-white/[0.08] text-white' : 'text-slate-400 hover:bg-white/[0.05] hover:text-white',
                    )}
                  >
                    {active ? <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-blue-500" /> : null}
                    <Icon className={cx('h-4 w-4 shrink-0', active ? 'text-blue-400' : '')} />
                    {collapsed ? null : <span className="truncate">{it.label}</span>}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="shrink-0 border-t border-white/[0.06] p-2">
          <button type="button" onClick={toggleCollapsed} className="hidden h-9 w-full items-center justify-center rounded-lg text-slate-500 transition hover:bg-white/[0.05] hover:text-white lg:flex" aria-label={collapsed ? '展开菜单' : '折叠菜单'}>
            {collapsed ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-200/80 bg-white/80 px-4 backdrop-blur">
          <button type="button" className="icon-btn lg:hidden" onClick={() => setMobileOpen(true)} aria-label="打开菜单">
            <Menu className="h-5 w-5" />
          </button>
          <ol className="flex min-w-0 items-center gap-1 text-[13px]">
            {crumbs.map((c, i) => (
              <li key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1">
                {i > 0 ? <ChevronRight className="h-3 w-3 shrink-0 text-slate-300" /> : null}
                {c.href ? (
                  <Link href={c.href} className="truncate text-slate-500 transition hover:text-blue-700">
                    {c.label}
                  </Link>
                ) : (
                  <span className={cx('truncate', i === 0 ? 'text-slate-400' : 'font-medium text-slate-800')}>{c.label}</span>
                )}
              </li>
            ))}
          </ol>
          <div className="ml-auto flex shrink-0 items-center gap-3">
            {user.isAdmin ? <span className="badge bg-amber-50 text-amber-700 ring-amber-600/10">管理员</span> : null}
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 text-white" aria-hidden="true">
                <User className="h-4 w-4" />
              </span>
              <div className="hidden text-[13px] leading-tight sm:block">
                <div className="font-medium text-slate-800">{user.name}</div>
                <div className="text-[11px] text-slate-400">{user.email}</div>
              </div>
            </div>
            <button type="button" onClick={() => void logout()} className="btn btn-ghost h-8 px-2.5 text-xs" title="退出登录">
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">退出</span>
            </button>
          </div>
        </header>
        <main className="min-w-0 flex-1 overflow-y-auto p-6 lg:px-8 lg:py-7">{children}</main>
      </div>
    </div>
  );
}

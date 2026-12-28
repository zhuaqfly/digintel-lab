import type { ReactNode } from 'react';
import Link from 'next/link';

// 统一页头：标题 + 一行说明 + 右侧操作 + 页签行，各页面只传内容，不再各自拼版式

export interface PageTabItem {
  key: string;
  label: string;
  /** 数量直接跟在页签文字后面 */
  count?: number;
  active: boolean;
  href: string;
}

export function PageHeader({ title, subtitle, actions, tabs }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; tabs?: ReactNode }) {
  return (
    <header className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 flex-1">
          <h1 className="page-title">{title}</h1>
          {subtitle ? <p className="page-subtitle">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {tabs}
    </header>
  );
}

/** 以链接切换的页签行（服务端页面用 searchParams 记录当前页签） */
export function PageTabs({ items }: { items: PageTabItem[] }) {
  return (
    <nav className="segmented" aria-label="页签">
      {items.map((t) => (
        <Link key={t.key} href={t.href} aria-pressed={t.active}>
          {t.label}
          {t.count !== undefined ? <span className="tab-count">{t.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

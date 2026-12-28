'use client';

import type { QualityIssue } from '@/lib/quality';

const SEVERITY_LABEL: Record<QualityIssue['severity'], { label: string; cls: string }> = {
  block: { label: '阻塞', cls: 'bg-red-50 text-red-700' },
  warn: { label: '警告', cls: 'bg-amber-50 text-amber-700' },
};

/** 质量问题列表：无问题 → 绿色徽标；否则按严重级别显示徽标 + 说明 */
export function QualityIssues({ issues, title }: { issues: QualityIssue[] | null | undefined; title?: string }) {
  const list = issues ?? [];
  return (
    <div className="text-xs">
      {title ? <div className="mb-1 font-medium text-slate-700">{title}</div> : null}
      {list.length === 0 ? (
        <span className="badge bg-emerald-50 text-emerald-700">无问题</span>
      ) : (
        <ul className="space-y-1">
          {list.map((issue, i) => {
            const { label, cls } = SEVERITY_LABEL[issue.severity];
            return (
              <li key={`${issue.code}-${i}`} className="flex items-start gap-1.5">
                <span className={`badge shrink-0 ${cls}`}>{label}</span>
                <span className="text-slate-700">
                  {issue.message}
                  {issue.ref ? <span className="ml-1 text-slate-400">（{issue.ref}）</span> : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

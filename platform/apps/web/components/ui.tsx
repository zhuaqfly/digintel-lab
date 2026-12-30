'use client';

// 通用 UI 组件：表单字段 / 文件上传 / 分页 / 操作提示 / 空状态（样式类见 globals.css）
import { useRef, useState, type ReactNode } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, FileText, Inbox, Info, UploadCloud, X } from 'lucide-react';
import { cx } from '@/lib/cx';

/** 表单字段：标签在上、控件在下，可附一行说明；required 只显示星号（校验由调用方负责） */
export function FormField({ label, hint, required, children, className }: { label: ReactNode; hint?: ReactNode; required?: boolean; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <span className="field-label">
        {label}
        {required ? <span className="field-required">*</span> : null}
      </span>
      {children}
      {hint ? <p className="field-hint">{hint}</p> : null}
    </div>
  );
}

/** 文件大小：MB 保留一位小数，KB 取整 */
export function formatSize(bytes: number): string {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * 文件上传：未选择时为醒目的虚线拖拽区（点击 / 拖拽均可）；已选择时显示文件名、大小与「重新选择 / 移除」。
 * 选择后立即通过 onChange 回传，hidden input 由组件内部管理
 */
export function FileUpload({ file, onChange, accept, hint, disabled }: { file: File | null; onChange: (file: File | null) => void; accept?: string; hint?: ReactNode; disabled?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept={accept}
      className="hidden"
      disabled={disabled}
      // 阻止 input 自身的点击冒泡回外层拖拽区，避免重复触发选择框
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        const f = e.target.files?.[0];
        if (f) onChange(f);
      }}
    />
  );

  if (file) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50/60 py-2 pl-2 pr-2.5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white text-blue-600 shadow-sm ring-1 ring-slate-200">
          <FileText className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-slate-900" title={file.name}>
            {file.name}
          </div>
          <div className="text-xs text-slate-500">{formatSize(file.size)} · 保存时由服务端解析为正文并脱敏</div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" disabled={disabled} onClick={() => inputRef.current?.click()}>
          重新选择
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={disabled}
          aria-label="移除文件"
          title="移除文件"
          onClick={() => {
            onChange(null);
            if (inputRef.current) inputRef.current.value = '';
          }}
        >
          <X className="h-4 w-4" />
        </button>
        {fileInput}
      </div>
    );
  }

  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && inputRef.current?.click()}
      onKeyDown={(e) => {
        if (!disabled && (e.key === 'Enter' || e.key === ' ')) inputRef.current?.click();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files?.[0];
        if (f && !disabled) onChange(f);
      }}
      className={cx(
        'group cursor-pointer rounded-xl border-2 border-dashed px-6 py-7 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40',
        over ? 'border-blue-500 bg-blue-50' : 'border-slate-200 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/40',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <span className={cx('mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-white text-blue-600 shadow-sm ring-1 ring-slate-200 transition', !disabled && 'group-hover:scale-105')}>
        <UploadCloud className="h-5 w-5" />
      </span>
      <div className="mt-3 text-sm font-medium text-slate-800">点击选择文件，或将文件拖拽到此处</div>
      <div className="mt-1 text-xs text-slate-400">{hint ?? '支持 md / txt / docx / pdf，最大 20MB'}</div>
      {fileInput}
    </div>
  );
}

/** 页码列表：最多 5 个数字，两端省略（首页 / 末页始终显示） */
function pageItems(page: number, pages: number): (number | '…')[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const items: (number | '…')[] = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(pages - 1, page + 1);
  if (start > 2) items.push('…');
  for (let p = start; p <= end; p++) items.push(p);
  if (end < pages - 1) items.push('…');
  items.push(pages);
  return items;
}

/**
 * 分页条（放在表格卡片底部）：左侧「共 N 条，当前第 x–y 条」，右侧每页条数 + 上一页 / 页码 / 下一页。
 * offset 为当前偏移量，翻页与改每页条数均由调用方更新状态
 */
export function Pagination({ total, offset, limit, onPageChange, onLimitChange, limits = [20, 50, 100], className }: { total: number; offset: number; limit: number; onPageChange: (offset: number) => void; onLimitChange?: (limit: number) => void; limits?: number[]; className?: string }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(pages, Math.floor(offset / limit) + 1);
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + limit, total);
  return (
    <div className={cx('pagination', className)}>
      <span className="tabular-nums">
        共 {total} 条{total ? `，当前第 ${from}–${to} 条` : ''}
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {onLimitChange ? (
          <label className="mr-1 flex items-center gap-1.5 text-xs">
            每页
            <select className="select h-8 w-auto py-0 text-xs" value={limit} onChange={(e) => onLimitChange(Number(e.target.value))}>
              {limits.map((n) => (
                <option key={n} value={n}>
                  {n} 条
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <button type="button" className="page-btn" disabled={offset === 0} onClick={() => onPageChange(Math.max(0, offset - limit))} aria-label="上一页">
          <ChevronLeft className="h-4 w-4" />
        </button>
        {pageItems(page, pages).map((n, i) =>
          n === '…' ? (
            <span key={`gap-${i}`} className="px-1 text-slate-400">
              …
            </span>
          ) : (
            <button key={n} type="button" className="page-btn" aria-current={n === page ? 'page' : undefined} onClick={() => onPageChange((n - 1) * limit)}>
              {n}
            </button>
          ),
        )}
        <button type="button" className="page-btn" disabled={offset + limit >= total} onClick={() => onPageChange(offset + limit)} aria-label="下一页">
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

/** 操作提示：成功 / 错误 / 警告 / 信息，可关闭 */
export function Notice({ kind, children, onClose, className }: { kind: 'ok' | 'err' | 'warn' | 'info'; children: ReactNode; onClose?: () => void; className?: string }) {
  const Icon = kind === 'ok' ? CheckCircle2 : kind === 'err' ? AlertCircle : kind === 'warn' ? AlertTriangle : Info;
  return (
    <div className={cx('alert', `alert-${kind}`, className)} role={kind === 'err' ? 'alert' : 'status'}>
      <Icon className="mt-px h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 leading-5 [overflow-wrap:anywhere]">{children}</span>
      {onClose ? (
        <button type="button" className="shrink-0 rounded p-0.5 opacity-60 transition hover:opacity-100" onClick={onClose} aria-label="关闭提示">
          <X className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  );
}

/** 空状态：图标 + 标题 + 说明 + 可选操作 */
export function EmptyState({ icon, title, description, action, className }: { icon?: ReactNode; title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx('empty-state', className)}>
      <span className="empty-icon">{icon ?? <Inbox className="h-5 w-5" />}</span>
      <div className="mt-3 text-sm font-medium text-slate-700">{title}</div>
      {description ? <div className="mt-1 max-w-sm text-xs leading-relaxed text-slate-500">{description}</div> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

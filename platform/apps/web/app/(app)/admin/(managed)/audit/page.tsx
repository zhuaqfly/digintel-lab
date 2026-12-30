'use client';

// 审计日志（仅管理员）：按动作前缀筛选、分页（表格底部）、展开明细
import { Fragment, useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { PageHeader } from '@/components/shell/PageHeader';
import { EmptyState, Notice, Pagination } from '@/components/ui';

interface AuditItem {
  id: string;
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  action: string;
  target: string | null;
  detail: unknown;
  createdAt: string;
}

const ACTION_PREFIXES = ['user.', 'tenant.', 'settings.', 'release.', 'eval.', 'orchestration.', 'assessment.', 'artifact.', 'stage.', 'portal.', 'document.', 'knowledge.'];

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleString('zh-CN', { hour12: false });
}

export default function AuditPage() {
  const [prefix, setPrefix] = useState('');
  const [limit, setLimit] = useState(50);
  const [offset, setOffset] = useState(0);
  const [items, setItems] = useState<AuditItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (prefix) qs.set('action', prefix);
    try {
      const res = await fetch(`/api/admin/audit?${qs}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? `请求失败 ${res.status}`);
      setItems(data.items);
      setTotal(data.total);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    }
  }, [prefix, limit, offset]);

  useEffect(() => {
    void load();
  }, [load, tick]);

  return (
    <div>
      <PageHeader title="审计日志" subtitle="记录用户、租户、系统配置、发布与评测等关键操作，只读不可修改。" />
      <div className="toolbar mt-5">
        <select className="select w-auto" value={prefix} onChange={(e) => { setPrefix(e.target.value); setOffset(0); }} aria-label="按动作前缀筛选">
          <option value="">全部动作</option>
          {ACTION_PREFIXES.map((p) => (
            <option key={p} value={p}>
              {p}*
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-ghost" onClick={() => setTick((t) => t + 1)}>
          <RefreshCw size={14} />
          刷新
        </button>
      </div>

      {error ? <Notice className="mt-4" kind="err">{error}</Notice> : null}

      <div className="card mt-4 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th className="w-10" />
                <th>时间</th>
                <th>操作者</th>
                <th>动作</th>
                <th>对象</th>
              </tr>
            </thead>
            <tbody>
              {items === null ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-slate-500">
                    加载中…
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <EmptyState title="暂无记录" description={prefix ? '试试切换为「全部动作」' : '用户、租户、配置、发布与评测等操作会记录在这里'} />
                  </td>
                </tr>
              ) : (
                items.map((it) => {
                  const open = expanded === it.id;
                  const detail = it.detail === null || it.detail === undefined ? '' : JSON.stringify(it.detail, null, 2);
                  return (
                    <Fragment key={it.id}>
                      <tr className="align-top">
                        <td className="pr-0">
                          <button type="button" className="icon-btn" onClick={() => setExpanded(open ? null : it.id)} aria-label={open ? '收起' : '展开'} aria-expanded={open}>
                            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          </button>
                        </td>
                        <td className="whitespace-nowrap text-xs text-slate-500">{fmtTime(it.createdAt)}</td>
                        <td className="whitespace-nowrap">
                          <div className="text-slate-800">{it.userName ?? '—'}</div>
                          <div className="text-xs text-slate-500">{it.userEmail ?? ''}</div>
                        </td>
                        <td className="whitespace-nowrap">
                          <span className="badge bg-slate-100 text-slate-700">{it.action}</span>
                        </td>
                        <td className="max-w-xs break-all font-mono text-xs text-slate-600">{it.target ?? '—'}</td>
                      </tr>
                      {open ? (
                        <tr className="bg-slate-50/60">
                          <td />
                          <td colSpan={4} className="py-3">
                            {detail ? <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700">{detail}</pre> : <span className="text-xs text-slate-400">无明细</span>}
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Pagination total={total} offset={offset} limit={limit} onPageChange={setOffset} onLimitChange={(n) => { setLimit(n); setOffset(0); }} />
      </div>
    </div>
  );
}

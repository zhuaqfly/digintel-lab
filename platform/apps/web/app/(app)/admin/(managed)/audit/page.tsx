'use client';

// 审计日志（仅管理员）：按动作前缀筛选、分页、展开明细
import { Fragment, useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { PageHeader } from '@/components/shell/PageHeader';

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

  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + limit, total);
  const hasPrev = offset > 0;
  const hasNext = offset + limit < total;

  return (
    <div>
      <PageHeader title="审计日志" subtitle="记录用户、租户、系统配置、发布与评测等关键操作，只读不可修改。" />
      <div className="toolbar mt-4">
        <select className="select w-auto" value={prefix} onChange={(e) => { setPrefix(e.target.value); setOffset(0); }}>
          <option value="">全部动作</option>
          {ACTION_PREFIXES.map((p) => (
            <option key={p} value={p}>
              {p}*
            </option>
          ))}
        </select>
        <select className="select w-auto" value={limit} onChange={(e) => { setLimit(Number(e.target.value)); setOffset(0); }}>
          <option value={20}>每页 20 条</option>
          <option value={50}>每页 50 条</option>
          <option value={100}>每页 100 条</option>
        </select>
        <button type="button" className="btn btn-ghost" onClick={() => setTick((t) => t + 1)}>
          <RefreshCw size={14} />
          刷新
        </button>
      </div>

      {error ? <p className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

      <div className="card mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="w-8 px-3 py-2" />
              <th className="px-3 py-2 font-medium">时间</th>
              <th className="px-3 py-2 font-medium">操作者</th>
              <th className="px-3 py-2 font-medium">动作</th>
              <th className="px-3 py-2 font-medium">对象</th>
            </tr>
          </thead>
          <tbody>
            {items === null ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                  加载中…
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                  暂无记录
                </td>
              </tr>
            ) : (
              items.map((it) => {
                const open = expanded === it.id;
                const detail = it.detail === null || it.detail === undefined ? '' : JSON.stringify(it.detail, null, 2);
                return (
                  <Fragment key={it.id}>
                    <tr className="border-t border-slate-100 align-top hover:bg-slate-50">
                      <td className="px-3 py-2">
                        <button type="button" className="text-slate-400 hover:text-slate-700" onClick={() => setExpanded(open ? null : it.id)} aria-label={open ? '收起' : '展开'}>
                          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </button>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-500">{fmtTime(it.createdAt)}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <div className="text-slate-800">{it.userName ?? '—'}</div>
                        <div className="text-xs text-slate-500">{it.userEmail ?? ''}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <span className="badge bg-slate-100 text-slate-700">{it.action}</span>
                      </td>
                      <td className="max-w-xs break-all px-3 py-2 font-mono text-xs text-slate-600">{it.target ?? '—'}</td>
                    </tr>
                    {open ? (
                      <tr className="border-t border-slate-100 bg-slate-50">
                        <td />
                        <td colSpan={4} className="px-3 py-2">
                          {detail ? <pre className="overflow-x-auto rounded bg-white p-3 text-xs text-slate-700">{detail}</pre> : <span className="text-xs text-slate-400">无明细</span>}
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

      <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
        <span>
          第 {from}–{to} 条，共 {total} 条
        </span>
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost" disabled={!hasPrev} onClick={() => setOffset(Math.max(0, offset - limit))}>
            上一页
          </button>
          <button type="button" className="btn btn-ghost" disabled={!hasNext} onClick={() => setOffset(offset + limit)}>
            下一页
          </button>
        </div>
      </div>
    </div>
  );
}

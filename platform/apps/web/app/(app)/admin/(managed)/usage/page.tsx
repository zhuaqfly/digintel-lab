'use client';

// 模型与成本看板：按日成本折线 + 用途 / 用户 / 模型汇总表（数据来自 /api/admin/usage）
import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '@/components/shell/PageHeader';
import { Notice } from '@/components/ui';

interface Usage {
  total: { requests: number; promptTokens: number; completionTokens: number; cost: number; avgLatencyMs: number };
  byDay: { date: string; requests: number; cost: number }[];
  byUser: { userId: string; name: string; requests: number; cost: number }[];
  byModel: { model: string; requests: number; cost: number }[];
  byPurpose: { chat: number; eval: number; orchestration: number; extract: number; embedding: number; other: number };
  bySkill: { skillId: string; requests: number; promptTokens: number; completionTokens: number; cost: number }[];
}
type Range = '7d' | '30d';

async function api<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? `请求失败 ${res.status}`);
  return data as T;
}

const money = (n: number) => `¥${n.toFixed(4)}`;
const num = (n: number) => n.toLocaleString('zh-CN');
const PURPOSE_LABELS: [keyof Usage['byPurpose'], string][] = [
  ['chat', '对话'],
  ['eval', '评测'],
  ['orchestration', '编排'],
  ['extract', '提取'],
  ['embedding', '向量化'],
  ['other', '其他'],
];

/** 最近 N 天（本地日期），缺失日补 0 */
function fillDays(byDay: Usage['byDay'], days: number) {
  const map = new Map(byDay.map((d) => [d.date, d]));
  const out: { date: string; requests: number; cost: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push(map.get(key) ?? { date: key, requests: 0, cost: 0 });
  }
  return out;
}

function CostChart({ days }: { days: { date: string; requests: number; cost: number }[] }) {
  const w = 720;
  const h = 160;
  const pad = 28;
  const max = Math.max(...days.map((d) => d.cost), 0.0001);
  const x = (i: number) => pad + (i * (w - pad * 2)) / Math.max(days.length - 1, 1);
  const y = (v: number) => h - pad - (v / max) * (h - pad * 2);
  const points = days.map((d, i) => `${x(i)},${y(d.cost)}`).join(' ');
  const ticks = days.length <= 8 ? days.map((d, i) => i) : [0, Math.floor((days.length - 1) / 2), days.length - 1];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="每日成本折线图">
      <line x1={pad} x2={w - pad} y1={h - pad} y2={h - pad} stroke="#e2e8f0" />
      <line x1={pad} x2={w - pad} y1={pad} y2={pad} stroke="#e2e8f0" strokeDasharray="4 4" />
      <text x={pad - 4} y={pad + 4} fontSize="10" textAnchor="end" fill="#64748b">{money(max)}</text>
      <polyline points={points} fill="none" stroke="#1d4ed8" strokeWidth="2" />
      {days.map((d, i) => (
        <circle key={d.date} cx={x(i)} cy={y(d.cost)} r={d.requests ? 3 : 0} fill="#1d4ed8"><title>{`${d.date}：${d.requests} 次，${money(d.cost)}`}</title></circle>
      ))}
      {ticks.map((i) => (
        <text key={i} x={x(i)} y={h - 8} fontSize="10" textAnchor="middle" fill="#64748b">{days[i].date.slice(5)}</text>
      ))}
    </svg>
  );
}

export default function UsagePage() {
  const [range, setRange] = useState<Range>('7d');
  const [data, setData] = useState<{ range: number; usage: Usage } | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async (r: Range) => {
    try {
      setData(await api<{ range: number; usage: Usage }>(`/api/admin/usage?range=${r}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    }
  }, []);

  useEffect(() => {
    void load(range);
  }, [range, load]);

  const u = data?.usage;

  return (
    <div>
      <PageHeader title="模型与成本" />
      <div className="toolbar mt-4">
        <div className="segmented">
          {(['7d', '30d'] as Range[]).map((r) => (
            <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{r === '7d' ? '最近 7 天' : '最近 30 天'}</button>
          ))}
        </div>
      </div>
      {error ? <Notice className="mt-4" kind="err">{error}</Notice> : null}
      {u ? (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-5">
            {[
              ['请求数', num(u.total.requests)],
              ['输入 token', num(u.total.promptTokens)],
              ['输出 token', num(u.total.completionTokens)],
              ['成本', money(u.total.cost)],
              ['平均耗时', `${u.total.avgLatencyMs} ms`],
            ].map(([k, v]) => (
              <div key={k} className="card p-4">
                <div className="text-xs text-slate-500">{k}</div>
                <div className="mt-1 text-xl font-semibold tracking-tight text-slate-900 tabular-nums">{v}</div>
              </div>
            ))}
          </div>
          <div className="card mt-4 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>每日成本（{PURPOSE_LABELS.map(([k, label]) => `${label} ${u.byPurpose[k]} 次`).join(' · ')}）</span>
              <span>成本按模型单价估算，mock 与未定价模型计 0</span>
            </div>
            <CostChart days={fillDays(u.byDay, data!.range)} />
          </div>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div className="card overflow-hidden">
              <div className="card-header">
                <span className="card-title">按用户</span>
              </div>
              <table className="table">
                <thead>
                  <tr>
                    <th>用户</th>
                    <th className="text-right">请求数</th>
                    <th className="text-right">成本</th>
                  </tr>
                </thead>
                <tbody>
                  {u.byUser.map((x) => (
                    <tr key={x.userId}>
                      <td className="text-slate-800">{x.name}</td>
                      <td className="text-right">{num(x.requests)}</td>
                      <td className="text-right">{money(x.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card overflow-hidden">
              <div className="card-header">
                <span className="card-title">按模型</span>
              </div>
              <table className="table">
                <thead>
                  <tr>
                    <th>模型</th>
                    <th className="text-right">请求数</th>
                    <th className="text-right">成本</th>
                  </tr>
                </thead>
                <tbody>
                  {u.byModel.map((x) => (
                    <tr key={x.model}>
                      <td className="font-mono text-xs text-slate-800">{x.model}</td>
                      <td className="text-right">{num(x.requests)}</td>
                      <td className="text-right">{money(x.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card mt-4 overflow-hidden">
            <div className="card-header">
              <span className="card-title">按 Skill（评测用量）</span>
            </div>
            {u.bySkill.length === 0 ? <p className="px-5 py-6 text-xs text-slate-400">尚无按 Skill 记录的用量（新评测运行后产生）</p> : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Skill</th>
                    <th className="text-right">请求数</th>
                    <th className="text-right">输入 token</th>
                    <th className="text-right">输出 token</th>
                    <th className="text-right">成本</th>
                  </tr>
                </thead>
                <tbody>
                  {u.bySkill.map((x) => (
                    <tr key={x.skillId}>
                      <td className="font-mono text-xs text-slate-800">{x.skillId}</td>
                      <td className="text-right">{num(x.requests)}</td>
                      <td className="text-right">{num(x.promptTokens)}</td>
                      <td className="text-right">{num(x.completionTokens)}</td>
                      <td className="text-right">{money(x.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}

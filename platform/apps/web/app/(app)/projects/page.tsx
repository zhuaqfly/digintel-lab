'use client';

// 转型咨询项目（项目组合）：顶部状态 KPI（点击筛选）→ 工具栏（主题 / 搜索）→ 项目卡片网格（主题色、状态、阶段进度、企业、更新时间）；
// 下方「项目类型地图」默认折叠，展开后为咨询旅程矩阵（横轴为阶段、纵轴为主题，展示各类型项目数，可直接新建 / 展开项目），
// 点击地图中的主题图例可聚焦，卡片随之只显示该主题相关的项目
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { PageHeader } from '@/components/shell/PageHeader';
import ProjectJourney, { domainColor, type JourneyProject, type JourneyType } from '@/components/projects/project-journey';
import { compareDomains } from '@/lib/journey';

const STATUS: Record<string, { label: string; badge: string; bar: string }> = {
  draft: { label: '草稿', badge: 'bg-slate-100 text-slate-600', bar: '#94a3b8' },
  active: { label: '进行中', badge: 'bg-blue-50 text-blue-700', bar: '#2563eb' },
  closed: { label: '已结项', badge: 'bg-emerald-50 text-emerald-700', bar: '#10b981' },
};
const STATUS_ORDER = ['all', 'active', 'draft', 'closed'] as const;
type StatusKey = (typeof STATUS_ORDER)[number];

type StageRow = { stageKey: string; name: string; status: string };
type ProjectRow = JourneyProject & { typeName: string; currentStageKey: string | null; enterpriseName: string | null; stages: StageRow[] };

/** 阶段进度：已完成数 / 总数 + 一句当前所处阶段（stages 已按位置升序） */
function stageProgress(p: ProjectRow) {
  const total = p.stages.length;
  const done = p.stages.filter((s) => s.status === 'done').length;
  const current = p.stages.find((s) => s.stageKey === p.currentStageKey && s.status !== 'done') ?? p.stages.find((s) => s.status === 'active');
  const text = p.status === 'closed' ? `已结项 · ${done} / ${total} 个阶段` : p.status === 'draft' ? '尚未启动' : current ? `${current.name}（第 ${p.stages.indexOf(current) + 1} / ${total} 阶段）` : total ? '阶段未开始' : '未绑定生命周期';
  return { done, total, text, pct: total ? Math.round((done / total) * 100) : 0 };
}

export default function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectRow[] | null>(null);
  const [types, setTypes] = useState<JourneyType[]>([]);
  const [status, setStatus] = useState<StatusKey>('all');
  const [domain, setDomain] = useState('');
  const [query, setQuery] = useState('');
  const [showMap, setShowMap] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([fetch('/api/projects'), fetch('/api/project-types')])
      .then(async ([pr, tr]) => {
        const p = await pr.json();
        const t = await tr.json();
        if (!pr.ok) throw new Error(p?.error?.message ?? '加载失败');
        setProjects(p.projects);
        setTypes(t.types ?? []);
      })
      .catch((e) => setError(e instanceof Error ? e.message : '加载失败'));
  }, []);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: 0, draft: 0, active: 0, closed: 0 };
    projects?.forEach((p) => {
      c.all += 1;
      c[p.status] = (c[p.status] ?? 0) + 1;
    });
    return c;
  }, [projects]);

  /** 主题选项：各类型的主主题（去重，按能力目录 sort_order 排序） */
  const domains = useMemo(() => {
    const m = new Map<string, JourneyType['domain']>();
    types.forEach((t) => {
      if (!m.has(t.domain.id)) m.set(t.domain.id, t.domain);
    });
    return [...m.values()].sort(compareDomains);
  }, [types]);

  /** 聚焦主题时，只保留属于该主题（主 / 次）类型的项目 */
  const domainTypeIds = useMemo(() => (domain ? new Set(types.filter((t) => [t.domain.id, ...t.secondaryDomains.map((d) => d.id)].includes(domain)).map((t) => t.id)) : null), [types, domain]);

  const visible = useMemo(() => {
    if (!projects) return null;
    const q = query.trim().toLowerCase();
    return projects.filter((p) => (status === 'all' || p.status === status) && (!domainTypeIds || domainTypeIds.has(p.typeId)) && (!q || p.name.toLowerCase().includes(q) || p.typeName.toLowerCase().includes(q)));
  }, [projects, status, domainTypeIds, query]);
  const filtered = status !== 'all' || !!domain || !!query;

  return (
    <div>
      <PageHeader
        title="转型咨询项目"
        subtitle="按项目类型绑定生命周期模板，在阶段内与智能体协作并生成交付物"
        actions={
          <Link href="/projects/new" className="btn btn-primary">
            新建项目
          </Link>
        }
      />

      {error ? <p className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

      {/* 状态 KPI：点击筛选下方卡片 */}
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {STATUS_ORDER.map((k) => {
          const on = status === k;
          const meta = k === 'all' ? null : STATUS[k];
          return (
            <button
              key={k}
              type="button"
              aria-pressed={on}
              onClick={() => setStatus(k)}
              className={`card p-3 text-left transition hover:border-blue-300 hover:shadow-md ${on ? 'border-blue-400 ring-1 ring-blue-300' : ''}`}
            >
              <div className="text-xs text-slate-500">{k === 'all' ? '全部项目' : meta?.label}</div>
              <div className="mt-1 text-2xl font-semibold leading-none tabular-nums" style={{ color: meta?.bar ?? '#0f172a' }}>
                {counts[k]}
              </div>
            </button>
          );
        })}
      </div>

      <div className="toolbar mt-4">
        <input className="search" placeholder="搜索项目名称或类型…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className="flex items-center gap-2 text-xs text-slate-500">
          主题
          <select className="select w-auto" value={domain} onChange={(e) => setDomain(e.target.value)}>
            <option value="">全部主题</option>
            {domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        {filtered ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setStatus('all'); setDomain(''); setQuery(''); }}>
            清除筛选
          </button>
        ) : null}
        <span className="ml-auto text-xs text-slate-500">{visible ? `显示 ${visible.length} / ${projects?.length ?? 0} 个项目` : ''}</span>
      </div>

      {projects === null && !error ? <p className="mt-3 text-sm text-slate-500">加载中…</p> : null}
      {visible && visible.length === 0 ? (
        <div className="card mt-3 p-10 text-center text-sm text-slate-500">
          {projects?.length ? '没有符合筛选条件的项目。' : '还没有项目。'}
          {projects?.length ? (
            <button type="button" className="ml-1 text-blue-700 underline" onClick={() => { setStatus('all'); setDomain(''); setQuery(''); }}>
              清除筛选
            </button>
          ) : (
            <Link href="/projects/new" className="ml-1 text-blue-700 underline">
              创建第一个咨询项目
            </Link>
          )}
        </div>
      ) : null}

      {visible && visible.length > 0 ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((p) => {
            const c = domainColor(types.find((t) => t.id === p.typeId)?.domain.id ?? p.typeId);
            const st = STATUS[p.status] ?? { label: p.status, badge: 'bg-slate-100 text-slate-600', bar: '#64748b' };
            const sp = stageProgress(p);
            return (
              <Link key={p.id} href={`/projects/${p.id}`} className="card min-w-0 p-4 transition hover:border-blue-300 hover:shadow-md" style={{ borderLeftWidth: 4, borderLeftColor: c.solid }}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-slate-900" title={p.name}>
                      {p.name}
                    </div>
                    <div className="mt-0.5 truncate text-xs" style={{ color: c.text }} title={p.typeName}>
                      {p.typeName}
                    </div>
                  </div>
                  <span className={`badge shrink-0 ${st.badge}`}>{st.label}</span>
                </div>
                <div className="mt-3">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="truncate">{sp.text}</span>
                    {sp.total ? <span className="shrink-0 tabular-nums">{sp.done} / {sp.total}</span> : null}
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded bg-slate-100">
                    <div className="h-full rounded" style={{ width: `${sp.pct}%`, background: st.bar }} />
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="truncate">{p.enterpriseName ?? '未关联企业'}</span>
                  <span className="shrink-0">更新于 {new Date(p.updatedAt).toLocaleDateString('zh-CN')}</span>
                </div>
              </Link>
            );
          })}
        </div>
      ) : null}

      {projects !== null ? (
        <section className="card mt-5 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-800">项目类型地图</h2>
              <p className="mt-0.5 text-xs text-slate-500">横轴为咨询旅程（评估诊断 → 规划设计 → 实施落地 → 持续运营），纵轴为主题；卡片上的数字为项目数，点「+」直接新建，点击主题图例可聚焦上方项目卡片</p>
            </div>
            <button type="button" className="btn btn-ghost btn-sm shrink-0" aria-expanded={showMap} onClick={() => setShowMap((v) => !v)}>
              {showMap ? '收起地图' : '展开地图'}
            </button>
          </div>
          {showMap ? <div className="mt-3"><ProjectJourney mode="overview" types={types} projects={projects} focusDomain={domain || null} onFocusDomain={(d) => setDomain(d ?? '')} /></div> : null}
        </section>
      ) : null}
    </div>
  );
}

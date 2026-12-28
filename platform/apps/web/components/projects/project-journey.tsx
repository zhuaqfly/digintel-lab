'use client';

// 咨询旅程矩阵：横轴为服务形态（评估诊断 → 规划设计 → 实施落地 → 持续运营），纵轴为主题（按能力目录 sort_order，
// 转型战略与顶层规划在最上），类型卡片落在「主题 × 阶段」交叉格；培训赋能 / 售前支持作为贯穿服务显示在矩阵下方。
// 排序规则：主题行按 sort_order → 主题内按旅程阶段 → 同格类型按名称 → 类型下项目按最近更新。
// overview 模式作为「我的项目」主图（展开项目 / 快速新建），select 模式作为新建页的类型选型。
// ≥1280px 为矩阵布局，更窄的视口自动改为纵向旅程（卡片按主题顺序排列），任何宽度都不出现滚动条
import Link from 'next/link';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

export interface JourneyType {
  id: string;
  name: string;
  engagementModel: string;
  domain: { id: string; name: string; sortOrder?: number };
  secondaryDomains: { id: string; name: string }[];
  stagesCount: number;
  typicalScope?: string;
  /** 模板门禁结果：hint Skill 评测未全部通过时不能基于该类型启动项目 */
  gate?: { ok: boolean; reasons: string[] };
}

export interface JourneyProject {
  id: string;
  name: string;
  typeId: string;
  status: string;
  updatedAt: string;
}

import { ENGAGEMENT_MODELS, compareDomains, engagementLabel } from '@/lib/journey';

export { ENGAGEMENT_MODELS, engagementLabel };


/** 主题色：同一专业域在所有卡片 / 图例中保持一致 */
const DOMAIN_COLORS: Record<string, { solid: string; soft: string; text: string }> = {
  'transformation-strategy': { solid: '#4f46e5', soft: '#eef2ff', text: '#3730a3' },
  'ai-application': { solid: '#7c3aed', soft: '#f5f3ff', text: '#5b21b6' },
  'data-governance': { solid: '#0891b2', soft: '#ecfeff', text: '#155e75' },
  'it-planning': { solid: '#2563eb', soft: '#eff6ff', text: '#1e40af' },
  'business-process': { solid: '#d97706', soft: '#fffbeb', text: '#92400e' },
  'org-change': { solid: '#059669', soft: '#ecfdf5', text: '#065f46' },
};
const FALLBACK_COLORS = [
  { solid: '#64748b', soft: '#f1f5f9', text: '#334155' },
  { solid: '#db2777', soft: '#fdf2f8', text: '#9d174d' },
  { solid: '#ea580c', soft: '#fff7ed', text: '#9a3412' },
];
export function domainColor(domainId: string) {
  let hash = 0;
  for (const ch of domainId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return DOMAIN_COLORS[domainId] ?? FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
}

const STATUS_META: Record<string, { label: string; color: string }> = {
  draft: { label: '草稿', color: '#94a3b8' },
  active: { label: '进行中', color: '#2563eb' },
  closed: { label: '已结项', color: '#10b981' },
};
const statusLabel = (s: string) => STATUS_META[s]?.label ?? s;
const statusColor = (s: string) => STATUS_META[s]?.color ?? '#64748b';

const domainsOf = (t: JourneyType) => [t.domain.id, ...t.secondaryDomains.map((d) => d.id)];

/** 主题顺序：能力目录 sort_order 升序（转型战略 10 → 数据治理 20 → AI 应用 30 → IT 规划 / 组织变革 40 → 业务流程 50），未定义的排最后 */
const compareTypes = (a: JourneyType, b: JourneyType) => compareDomains(a.domain, b.domain) || a.name.localeCompare(b.name, 'zh-CN');

/** 是否使用横向轴布局（桌面宽度）；首帧按宽屏渲染以保持 SSR 一致，挂载后按视口修正 */
function useWideLayout() {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1280px)');
    const update = () => setWide(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return wide;
}

interface Props {
  types: JourneyType[];
  projects: JourneyProject[];
  mode: 'select' | 'overview';
  selectedId?: string;
  onSelect?: (typeId: string) => void;
  /** select 模式：点击「以此类型新建」 */
  onConfirm?: (typeId: string) => void;
  /** 聚焦的主题（点击图例切换）；聚焦后非该主题的类型淡化 */
  focusDomain?: string | null;
  onFocusDomain?: (domainId: string | null) => void;
}

export default function ProjectJourney({ types, projects, mode, selectedId, onSelect, onConfirm, focusDomain = null, onFocusDomain }: Props) {
  const [hoverId, setHoverId] = useState('');
  const [openId, setOpenId] = useState('');
  const wide = useWideLayout();

  /** 站点：只显示有项目类型的旅程形态（贯穿服务不占阶段位置） */
  const stops = useMemo(() => {
    const isStage = (k: string) => !ENGAGEMENT_MODELS.find((m) => m.key === k)?.crossCutting;
    const used = new Set(types.map((t) => t.engagementModel).filter(isStage));
    const known = ENGAGEMENT_MODELS.filter((m) => used.has(m.key)).map((m) => m.key);
    const extra = [...used].filter((k) => !ENGAGEMENT_MODELS.some((m) => m.key === k));
    return [...known, ...extra].map((key) => {
      const meta = ENGAGEMENT_MODELS.find((m) => m.key === key);
      return { key, label: meta?.label ?? key, hint: meta?.hint ?? '', types: types.filter((t) => t.engagementModel === key).sort(compareTypes) };
    });
  }, [types]);
  /** 贯穿服务：培训赋能 / 售前支持等，适用于旅程任意阶段 */
  const crossCuttingTypes = types.filter((t) => ENGAGEMENT_MODELS.find((m) => m.key === t.engagementModel)?.crossCutting);
  /** 主题纵轴：每个主题一行，只含占阶段位置的形态（贯穿服务另成一带）；行内类型按旅程阶段自然落格 */
  const themeRows = useMemo(() => {
    const isStage = (t: JourneyType) => !ENGAGEMENT_MODELS.find((m) => m.key === t.engagementModel)?.crossCutting;
    const rows = new Map<string, { id: string; name: string; sortOrder?: number; types: JourneyType[] }>();
    types.filter(isStage).forEach((t) => {
      const e = rows.get(t.domain.id);
      if (e) e.types.push(t);
      else rows.set(t.domain.id, { id: t.domain.id, name: t.domain.name, sortOrder: t.domain.sortOrder, types: [t] });
    });
    return [...rows.values()].sort(compareDomains);
  }, [types]);

  const projectsOf = (typeId: string) => projects.filter((p) => p.typeId === typeId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  /** 图例：主题 → 以其为主主题的类型数 */
  const legend = useMemo(() => {
    const m = new Map<string, { id: string; name: string; count: number; sortOrder?: number }>();
    types.forEach((t) => {
      const e = m.get(t.domain.id);
      if (e) e.count += 1;
      else m.set(t.domain.id, { id: t.domain.id, name: t.domain.name, count: 1, sortOrder: t.domain.sortOrder });
    });
    return [...m.values()].sort(compareDomains);
  }, [types]);

  /** 与悬停类型共享主题（主 / 次）的类型 → 视为联动 */
  const related = useMemo(() => {
    if (!hoverId) return new Set<string>();
    const src = types.find((t) => t.id === hoverId);
    if (!src) return new Set<string>();
    const ds = new Set(domainsOf(src));
    return new Set(types.filter((t) => t.id !== src.id && domainsOf(t).some((d) => ds.has(d))).map((t) => t.id));
  }, [hoverId, types]);

  const total = projects.length;

  const projectLine = (p: JourneyProject) => (
    <div key={p.id} className="flex items-center justify-between gap-2 py-0.5">
      <span className="truncate text-slate-700">{p.name}</span>
      <span className="shrink-0" style={{ color: statusColor(p.status) }}>
        {statusLabel(p.status)}
      </span>
    </div>
  );

  /** 类型卡片（横 / 纵布局共用） */
  const renderCard = (t: JourneyType) => {
    const c = domainColor(t.domain.id);
    const list = projectsOf(t.id);
    const count = list.length;
    const size = count ? Math.min(40, 22 + Math.round(Math.sqrt(count) * 5)) : 22;
    const selected = mode === 'select' && selectedId === t.id;
    const open = mode === 'overview' && openId === t.id;
    const inFocus = !focusDomain || domainsOf(t).includes(focusDomain);
    const dimmed = !inFocus || (hoverId !== '' && hoverId !== t.id && !related.has(t.id));
    const byStatus = (s: string) => list.filter((p) => p.status === s).length;
    const activate = () => {
      if (mode === 'select') onSelect?.(t.id);
      else setOpenId(open ? '' : t.id);
    };
    return (
      <div
        key={t.id}
        role="button"
        tabIndex={0}
        aria-pressed={mode === 'select' ? selected : undefined}
        onClick={activate}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            activate();
          }
        }}
        onMouseEnter={() => setHoverId(t.id)}
        onMouseLeave={() => setHoverId('')}
        className={`group relative rounded-lg border border-slate-200 bg-white p-3 transition ${dimmed ? 'opacity-40' : 'cursor-pointer hover:shadow-md'} ${selected ? 'ring-2' : ''}`}
        style={{ borderLeftWidth: 4, borderLeftColor: c.solid, ...(selected ? { boxShadow: `0 0 0 2px ${c.solid}` } : {}) }}
      >
        {/* overview：右上角快速新建 */}
        {mode === 'overview' ? (
          <Link href={`/projects/new?type=${t.id}`} title="新建此类型项目" onClick={(e) => e.stopPropagation()} className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full text-base leading-none text-white shadow hover:opacity-80" style={{ background: c.solid }}>
            +
          </Link>
        ) : null}
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-slate-900">
              {t.name}
              {mode === 'select' && t.gate && !t.gate.ok ? (
                <span className="badge ml-2 bg-amber-50 text-amber-700" title={t.gate.reasons.join('\n')}>
                  Skill 评测门禁未通过
                </span>
              ) : null}
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: c.text }}>
              {/* 矩阵布局下主题已由左侧纵轴表达，卡片内不再重复 */}
              {wide ? null : t.domain.name}
              {/* 次要主题：小圆点标色，说明与其他主题卡片「联动」的来源 */}
              {t.secondaryDomains.length ? (
                <span className="ml-1 inline-flex items-center gap-0.5 align-middle">
                  {t.secondaryDomains.map((d) => (
                    <span key={d.id} className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: domainColor(d.id).solid }} title={`次要主题：${d.name}`} />
                  ))}
                </span>
              ) : null}
              {wide ? ' ' : ' · '}{t.stagesCount} 个阶段
            </div>
          </div>
          <div className="relative shrink-0">
            {/* 数量气泡：面积随项目数增长 */}
            <div
              className="flex items-center justify-center rounded-full font-semibold"
              style={{ width: size, height: size, background: count ? c.solid : '#f1f5f9', color: count ? '#fff' : '#94a3b8', fontSize: size > 30 ? 14 : 12 }}
              title={count ? `${count} 个项目` : '尚无项目'}
            >
              {count}
            </div>
            {/* 悬停：最近项目 */}
            {count ? (
              <div className="pointer-events-none invisible absolute right-0 top-full z-20 mt-1 w-64 rounded-md border border-slate-200 bg-white p-2 text-xs shadow-lg group-hover:visible">
                <div className="mb-1 font-medium text-slate-600">最近项目（{count}）</div>
                {list.slice(0, 5).map(projectLine)}
              </div>
            ) : null}
          </div>
        </div>

        {/* 状态分布 */}
        {count ? (
          <div className="mt-2 flex h-1.5 overflow-hidden rounded bg-slate-100">
            {Object.entries(STATUS_META).map(([s, m]) => (byStatus(s) ? <div key={s} style={{ width: `${(byStatus(s) / count) * 100}%`, background: m.color }} title={`${m.label} ${byStatus(s)}`} /> : null))}
          </div>
        ) : (
          <div className="mt-2 text-[11px] text-slate-400">尚无项目</div>
        )}

        {/* 联动标签：绝对定位，避免悬停时撑高卡片导致下方卡片位移而抖动 */}
        {hoverId && hoverId !== t.id && related.has(t.id) ? <span className="badge pointer-events-none absolute bottom-2 right-3" style={{ background: c.soft, color: c.text }}>联动</span> : null}
        {selected && onConfirm ? (
          <button type="button" onClick={(e) => (e.stopPropagation(), onConfirm(t.id))} className="mt-2 inline-flex items-center gap-1 text-xs font-medium hover:underline" style={{ color: c.text }}>
            以此类型新建 →
          </button>
        ) : null}

        {/* overview：展开该类型的项目 */}
        {open ? (
          <div className="mt-2 space-y-0.5 border-t border-slate-100 pt-2" onClick={(e) => e.stopPropagation()}>
            {list.slice(0, 6).map((p) => (
              <Link key={p.id} href={`/projects/${p.id}`} className="block rounded px-2 py-1 text-xs hover:bg-slate-50">
                {projectLine(p)}
              </Link>
            ))}
            {list.length > 6 ? <div className="px-2 text-[11px] text-slate-400">另有 {list.length - 6} 个项目…</div> : null}
          </div>
        ) : null}
      </div>
    );
  };

  const node = (content: ReactNode, className: string, title?: string) => (
    <div className={`relative flex h-[58px] w-[58px] shrink-0 items-center justify-center rounded-full border-[3px] bg-white text-base font-semibold ${className}`} title={title}>
      {content}
    </div>
  );

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-400">主题</span>
        {legend.map((d) => {
          const c = domainColor(d.id);
          const on = focusDomain === d.id;
          return (
            <button
              key={d.id}
              type="button"
              onClick={() => onFocusDomain?.(on ? null : d.id)}
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 transition"
              style={{ background: on ? c.solid : c.soft, color: on ? '#fff' : c.text, borderColor: c.solid }}
              title={on ? '取消聚焦' : `只看「${d.name}」相关类型与项目`}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: on ? '#fff' : c.solid }} />
              {d.name}
              <span className="opacity-70">{d.count}</span>
            </button>
          );
        })}
        <span className="ml-auto text-slate-400">
          共 {types.length} 个类型 · {total} 个项目 · 悬停查看联动，点击{mode === 'overview' ? '展开项目' : '选择类型'}
        </span>
      </div>

      {wide ? (
        // 旅程矩阵：顶部横轴为阶段站点，左侧纵轴为主题（能力目录顺序），卡片落在「主题 × 阶段」交叉格
        <div className="mt-4">
          <div className="flex">
            <div className="w-44 shrink-0 self-end pb-1 text-[11px] text-slate-400">主题 ↓ ／ 阶段 →</div>
            <div className="relative min-w-0 flex-1">
              <div className="absolute left-[12.5%] right-0 top-[27px] h-[3px] rounded bg-gradient-to-r from-blue-200 via-blue-400 to-blue-500" />
              <div className="journey-flow absolute left-[12.5%] right-0 top-[27px] h-[3px] rounded" />
              <div className="absolute right-0 top-[20px] h-3.5 w-3.5 rotate-45 border-r-[3px] border-t-[3px] border-blue-500" />
              <div className="flex">
                {stops.map((stop, i) => (
                  <div key={stop.key} className="flex min-w-0 flex-1 flex-col items-center">
                    {node(i + 1, 'border-blue-600 text-blue-700', stop.hint)}
                    <div className="mt-1 text-sm font-semibold text-slate-800">{stop.label}</div>
                    <div className="text-[11px] text-slate-500">{stop.hint}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-col gap-4">
            {themeRows.map((row, r) => {
              const c = domainColor(row.id);
              const on = focusDomain === row.id;
              return (
                <div key={row.id} className="relative flex">
                  {r < themeRows.length - 1 ? (
                    <>
                      <div className="absolute -bottom-[30px] left-[12.5px] top-[14px] w-[3px] bg-gradient-to-b from-blue-300 to-blue-500" />
                      <div className="journey-flow-v absolute -bottom-[30px] left-[12.5px] top-[14px] w-[3px]" />
                    </>
                  ) : null}
                  {/* 主题站点：点击聚焦 / 取消聚焦（与图例一致） */}
                  <button
                    type="button"
                    onClick={() => onFocusDomain?.(on ? null : row.id)}
                    className={`flex w-44 shrink-0 cursor-pointer items-start gap-2 pr-2 text-left transition ${focusDomain && !on ? 'opacity-40' : ''}`}
                    title={on ? '取消聚焦' : `只看「${row.name}」相关类型与项目`}
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-[3px] bg-white" style={{ borderColor: c.solid }}>
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: c.solid }} />
                    </span>
                    <span className="min-w-0 pt-0.5">
                      <span className="block truncate text-sm font-semibold text-slate-800">{row.name}</span>
                      <span className="block text-[11px] text-slate-500">{row.types.length} 个类型</span>
                    </span>
                  </button>
                  {stops.map((stop) => {
                    const cell = row.types.filter((t) => t.engagementModel === stop.key);
                    return (
                      <div key={stop.key} className="flex min-w-0 flex-1 flex-col px-2">
                        {cell.length ? (
                          <div className="flex flex-col gap-2">{cell.map(renderCard)}</div>
                        ) : (
                          <div className="flex-1 rounded-lg border border-dashed border-slate-100" title="该主题暂无此阶段的项目类型" />
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        // 纵向旅程：站点在左、卡片在右，适用于窄视口；连线按行分段，止于最后一个站点
        <div className="mt-4">
          <div className="flex flex-col gap-4">
            {stops.map((stop, i) => (
              <div key={stop.key} className="relative flex gap-4">
                {i < stops.length - 1 ? (
                  <>
                    <div className="absolute -bottom-4 left-[27px] top-[29px] w-[3px] bg-gradient-to-b from-blue-300 to-blue-500" />
                    <div className="journey-flow-v absolute -bottom-4 left-[27px] top-[29px] w-[3px]" />
                  </>
                ) : null}
                {node(i + 1, 'border-blue-600 text-blue-700', stop.hint)}
                <div className="min-w-0 flex-1">
                  <div className="flex h-[58px] flex-col justify-center">
                    <div className="text-sm font-semibold text-slate-800">{stop.label}</div>
                    <div className="text-[11px] text-slate-500">{stop.hint}</div>
                  </div>
                  <div className="mt-2 flex flex-col gap-2">{stop.types.map(renderCard)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {crossCuttingTypes.length ? (
        // 贯穿服务带：不占旅程阶段位置，横跨轴线之下
        <div className="mt-5 flex flex-col gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-3 md:flex-row md:items-start">
          <div className="flex shrink-0 items-center gap-2 md:w-40 md:flex-col md:items-start md:gap-1 md:pt-1">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-slate-300 bg-white text-sm text-slate-500" aria-hidden>
              ⇄
            </span>
            <div>
              <div className="text-sm font-semibold text-slate-700">贯穿服务</div>
              <div className="text-[11px] text-slate-500">适用于旅程任意阶段</div>
            </div>
          </div>
          <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {crossCuttingTypes.map(renderCard)}
          </div>
        </div>
      ) : null}
    </div>
  );
}

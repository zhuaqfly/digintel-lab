'use client';

// 企业转型总览：单页纵向阅读，不再分页签 —— 顶部关键指标（点击跳到对应节）→ 吸顶锚点导航（滚动时高亮当前节）→ 三节依次铺开：
// 成熟度评估（主模型 + 辅助模型）/ 优先级分析（优先级、价值、ROI、复盘、校验）/ 企业图谱（可缩放画布 + 右侧检查器）；
// 本体对象目录见「本体与能力 → 本体模型」。URL 参数：?enterprise= 企业、?tab= 旧页签名（打开后滚动到对应节）、?node= 打开后在图谱中选中的节点（如从项目页的「咨询项目节点」链接过来）
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PageHeader } from '@/components/shell/PageHeader';
import { AnalysisTab } from '@/components/ontology/AnalysisPanels';
import { GraphCanvas } from '@/components/ontology/GraphCanvas';
import { Inspector } from '@/components/ontology/Inspector';
import { MaturityTab, maturitySummary } from '@/components/ontology/MaturityTab';
import { api, type Payload } from '@/components/ontology/types';

/** 旧 ?tab= 页签名 → 对应节的锚点 */
const LEGACY_TAB: Record<string, string> = { maturity: 'sec-maturity', analysis: 'sec-analysis', graph: 'sec-graph' };
const SECTIONS = [
  ['sec-maturity', '成熟度评估'],
  ['sec-analysis', '优先级分析'],
  ['sec-graph', '企业图谱'],
] as const;
type SectionId = (typeof SECTIONS)[number][0];

interface EnterpriseRef {
  id: string;
  name: string;
  industry: string;
}

const scrollToSection = (id: string) => document.getElementById(id)?.scrollIntoView({ block: 'start' });

/** 顶部关键指标：成熟度现状 + 分析主线各环节的关键数，点任一指标跳到对应节 / 分析组 */
function OverviewKpis({ payload }: { payload: Payload }) {
  const maturity = maturitySummary(payload);
  const m = payload.views.matrix;
  const responded = (e: (typeof m)[number]) => e.responses.length > 0 || e.engagements.length > 0;
  const unanswered = m.filter((e) => !responded(e)).length;
  const v = payload.views.value.summary;
  const brokenOutcomes = v.outcomes - v.addressed;
  const tile = (href: string, label: string, value: string | number, sub: string, tone: 'sky' | 'emerald' | 'amber' | 'rose') => {
    const color = { sky: 'text-sky-700', emerald: 'text-emerald-700', amber: 'text-amber-700', rose: 'text-rose-700' }[tone];
    const bar = { sky: 'bg-sky-400', emerald: 'bg-emerald-400', amber: 'bg-amber-400', rose: 'bg-rose-400' }[tone];
    return (
      <button type="button" onClick={() => scrollToSection(href)} className="rounded-md border border-slate-200 bg-white p-2.5 text-left transition hover:border-blue-300 hover:shadow-sm">
        <div className="flex items-center gap-1.5">
          <span className={`inline-block h-2 w-2 rounded-full ${bar}`} />
          <span className="text-[11px] text-slate-500">{label}</span>
        </div>
        <div className={`mt-1 text-xl font-semibold leading-none tabular-nums ${color}`}>{value}</div>
        <div className="mt-1 text-[11px] leading-snug text-slate-500">{sub}</div>
      </button>
    );
  };
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
      {tile('sec-maturity', `整体成熟度${maturity?.model.name ? `（${maturity.model.name}）` : ''}`, maturity?.assessed ? maturity.current.toFixed(1) : '—', maturity?.assessed ? `${maturity.level} · ${maturity.assessed} 个能力 / ${maturity.dimensions} 个维度` : '尚无能力参与评估', 'sky')}
      {tile('sec-analysis', '优先推进', m.filter((e) => e.quadrant === '速赢' || e.quadrant === '重点攻关').length, `共 ${m.length} 条评估 · 速赢 ${m.filter((e) => e.quadrant === '速赢').length} · 重点攻关 ${m.filter((e) => e.quadrant === '重点攻关').length}`, 'emerald')}
      {tile('sec-analysis', '尚无回应', unanswered, unanswered ? '建议立项或纳入现有项目' : '全部已有回应', unanswered ? 'amber' : 'emerald')}
      {tile('sec-analysis', '价值链断点', brokenOutcomes, brokenOutcomes ? `${brokenOutcomes} 项成效没有举措贡献` : '每项成效都有举措贡献', brokenOutcomes ? 'rose' : 'emerald')}
      {tile('sec-analysis', '交付物已出文件', `${v.delivered} / ${v.deliverables}`, v.deliverables ? `共 ${v.projects} 个项目` : '尚未定义交付物', v.delivered < v.deliverables ? 'amber' : 'emerald')}
      {tile('sec-analysis', '校验问题', payload.issues.length, payload.issues.length ? '到「复盘与校验」查看并定位修复' : '整图符合本体规则', payload.issues.length ? 'amber' : 'emerald')}
    </div>
  );
}

export default function OntologyPage() {
  const [enterprises, setEnterprises] = useState<EnterpriseRef[]>([]);
  const [enterpriseId, setEnterpriseId] = useState('');
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState('');
  const [active, setActive] = useState<SectionId>('sec-maturity');
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState<{ layer: string | null } | null>(null);
  /** 打开后要滚动到的节（来自 ?tab= / ?node=），待数据与画布挂载后执行 */
  const pendingScroll = useRef('');

  /** 载入企业图；selectId 为 undefined 时不改变当前选中，为 null 表示清空，为节点 id 且存在时选中它 */
  const load = useCallback(async (id: string, selectId?: string | null) => {
    setError('');
    try {
      const data = await api<Payload>(`/api/ontology/enterprises/${id}`);
      setPayload(data);
      if (selectId === null) setSelected(null);
      else if (selectId !== undefined) setSelected(data.graph.nodes.some((n) => n.id === selectId) ? selectId : null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  // 首次加载：企业列表 + ?enterprise= 指定的企业（默认第一个）+ ?tab= / ?node= 指定打开后滚动到的节
  useEffect(() => {
    api<{ enterprises: EnterpriseRef[] }>('/api/ontology/enterprises')
      .then((d) => {
        setEnterprises(d.enterprises);
        const params = new URLSearchParams(location.search);
        const wanted = params.get('enterprise');
        const id = d.enterprises.some((e) => e.id === wanted) ? (wanted as string) : (d.enterprises[0]?.id ?? '');
        setEnterpriseId(id);
        const node = params.get('node');
        const tab = params.get('tab');
        pendingScroll.current = node ? 'sec-graph' : LEGACY_TAB[tab ?? ''] ?? '';
        if (id) void load(id, node);
      })
      .catch((e) => setError((e as Error).message));
  }, [load]);

  // 数据就绪后执行深链接滚动（锚点导航为吸顶条，各节用 scroll-mt 预留其高度）
  useEffect(() => {
    if (!payload || !pendingScroll.current) return;
    const id = pendingScroll.current;
    pendingScroll.current = '';
    // 等一帧让图谱画布等完成布局
    requestAnimationFrame(() => scrollToSection(id));
  }, [payload]);

  // 滚动高亮：以吸顶导航下沿为基准线，取最后一个「顶部已越过基准线」的节（各节 scroll-mt 与此对齐）
  useEffect(() => {
    const scroller: Element | Window = document.getElementById('sec-maturity')?.closest('main') ?? window;
    const nav = document.querySelector<HTMLElement>('nav[aria-label="页面分节导航"]');
    const update = () => {
      const line = (nav?.getBoundingClientRect().bottom ?? 0) + 8;
      let current: SectionId = SECTIONS[0][0];
      for (const [id] of SECTIONS) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= line) current = id;
      }
      // 滚到底时最后一节可能不够高、顶部越不过基准线，此时直接视为当前节
      if (scroller instanceof Element && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) current = SECTIONS[SECTIONS.length - 1][0];
      setActive(current);
    };
    update();
    scroller.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      scroller.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [payload]);

  /** 从成熟度 / 分析节定位到图谱中的节点：滚到图谱节并打开检查器 */
  const openNode = (id: string) => {
    setSelected(id);
    setCreating(null);
    scrollToSection('sec-graph');
  };

  const referenceCount = payload ? payload.graph.nodes.filter((n) => n.enterpriseId === null).length : 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="企业转型总览"
        subtitle={
          <>
            一页看完企业的转型位置：成熟度现状 → 优先级分析 → 企业图谱；对象与规则的定义见
            <Link href="/admin/ontology-model" className="ml-1 text-blue-700 hover:underline">
              本体模型
            </Link>
            。
          </>
        }
        actions={
          <label className="flex items-center gap-2 text-xs text-slate-500">
            企业
            <select
              className="select"
              value={enterpriseId}
              onChange={(e) => {
                setEnterpriseId(e.target.value);
                setSelected(null);
                setCreating(null);
                void load(e.target.value, null);
              }}
            >
              {enterprises.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}（{e.industry}）
                </option>
              ))}
            </select>
          </label>
        }
      />

      {error ? <p className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}
      {!payload ? <p className="text-sm text-slate-500">{error ? '' : '加载中…'}</p> : null}

      {payload ? (
        <>
          <OverviewKpis payload={payload} />

          <nav aria-label="页面分节导航" className="sticky top-0 z-20 bg-slate-50 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="segmented">
                {SECTIONS.map(([id, label]) => (
                  <button key={id} type="button" aria-pressed={active === id} onClick={() => scrollToSection(id)}>
                    {label}
                  </button>
                ))}
              </span>
              <span className="text-xs text-slate-400">
                本体 {payload.schemaInfo.ontologyId} v{payload.schemaInfo.version} · {referenceCount} 个参考节点 + {payload.graph.nodes.length - referenceCount} 个企业节点 · 校验问题 {payload.issues.length}
              </span>
            </div>
          </nav>

          <section id="sec-maturity" className="scroll-mt-24">
            <MaturityTab payload={payload} onOpenNode={openNode} />
          </section>
          <section id="sec-analysis" className="scroll-mt-24">
            <AnalysisTab payload={payload} onOpenNode={openNode} />
          </section>
          <section id="sec-graph" className="scroll-mt-24">
            <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
              <h2 className="text-sm font-semibold text-slate-900">企业图谱</h2>
              <span className="text-xs text-slate-500">以本体模型为底座查看和编辑企业的转型实例：拖拽平移、滚轮缩放，点击节点在右侧检查器中查看与编辑，右上角可新增节点</span>
            </div>
            <GraphCanvas
              payload={payload}
              selected={selected}
              onSelect={(id) => {
                setSelected(id);
                if (id) setCreating(null);
              }}
              onAdd={() => {
                setSelected(null);
                setCreating({ layer: null });
              }}
            />
          </section>

          {selected || creating ? (
            <Inspector
              payload={payload}
              selectedId={selected}
              creating={creating}
              onClose={() => {
                setSelected(null);
                setCreating(null);
              }}
              onSaved={(id, notice) => void load(enterpriseId, id ?? selected).then(() => notice && setError(notice))}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

'use client';

// 企业转型总览：以「战略蓝图」为统领的导览式页面——3D 蓝图（本体图层叠成可旋转的蓝图，层间光束为转型主线，底座是三个观察视角）是全页的导航中枢：
// 点击图层 → 右侧「蓝图解读」固定显示该层（再点可展开到对象）；三个视角（成熟度评估 / 优先级分析 / 企业图谱）是蓝图底座上的内容要素，
// 点击底座（或解读中的关键数、转型主线环节）才在蓝图下方展开对应内容，一次只看一个视角，再点一次收起；从蓝图进入图谱时可按图层过滤。
// URL 参数：?enterprise= 企业、?tab= 视角名（maturity / analysis / graph）、?node= 打开后在图谱中选中的节点（如从项目页的「咨询项目节点」链接过来）。本体对象目录见「本体与能力 → 本体模型」
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PageHeader } from '@/components/shell/PageHeader';
import { AnalysisTab } from '@/components/ontology/AnalysisPanels';
import { BlueprintScene, type LensKey, LENSES } from '@/components/ontology/BlueprintScene';
import { GraphCanvas } from '@/components/ontology/GraphCanvas';
import { Inspector } from '@/components/ontology/Inspector';
import { MaturityTab } from '@/components/ontology/MaturityTab';
import { api, type Payload } from '@/components/ontology/types';
import { Notice } from '@/components/ui';

interface EnterpriseRef {
  id: string;
  name: string;
  industry: string;
}

export default function OntologyPage() {
  const [enterprises, setEnterprises] = useState<EnterpriseRef[]>([]);
  const [enterpriseId, setEnterpriseId] = useState('');
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState('');
  /** 当前展开的视角（null = 收起，页面只有蓝图） */
  const [lens, setLens] = useState<LensKey | null>(null);
  /** 图谱视角只看某个本体图层（从蓝图图层进入时设置） */
  const [graphLayer, setGraphLayer] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState<{ layer: string | null } | null>(null);
  const lensRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  /** 打开后要选中的节点（来自 ?node=），待数据就绪后处理 */
  const pendingNode = useRef<string | null>(null);
  /** 深链接指定的视角尚未应用（等数据就绪后再切换并滚动） */
  const pendingLens = useRef<LensKey | null>(null);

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

  /** 展开 / 收起一个视角：图谱视角可按图层过滤、可同时选中节点；展开后滚到视角内容，收起后回到蓝图 */
  const openLens = useCallback((next: LensKey | null, opts?: { layer?: string; node?: string }) => {
    setLens(next);
    setGraphLayer(next === 'graph' ? (opts?.layer ?? null) : null);
    if (opts?.node) {
      setSelected(opts.node);
      setCreating(null);
    } else if (opts?.layer) {
      setSelected(null);
      setCreating(null);
    }
    requestAnimationFrame(() => (next ? lensRef.current : sceneRef.current)?.scrollIntoView({ block: 'start' }));
  }, []);

  // 首次加载：企业列表 + ?enterprise= 指定的企业（默认第一个）+ ?tab= / ?node= 指定的视角与节点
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
        const wantedLens = node ? 'graph' : LENSES.some(([key]) => key === tab) ? (tab as LensKey) : null;
        if (wantedLens) pendingLens.current = wantedLens;
        if (node) pendingNode.current = node;
        if (id) void load(id, node);
      })
      .catch((e) => setError((e as Error).message));
  }, [load]);

  // 数据就绪后应用深链接的视角（图谱画布等完成布局后再滚动）
  useEffect(() => {
    if (!payload || !pendingLens.current) return;
    const next = pendingLens.current;
    pendingLens.current = null;
    openLens(next, { node: pendingNode.current ?? undefined });
    pendingNode.current = null;
  }, [payload, openLens]);

  const referenceCount = payload ? payload.graph.nodes.filter((n) => n.enterpriseId === null).length : 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="企业转型总览"
        subtitle={
          <>
            以战略蓝图统领导览：点击蓝图中的图层，右侧固定显示该层的解读并可下钻到对象；蓝图底座上的三个视角（成熟度、优先级、图谱）点击后才展开对应内容，一次只看一个。对象与规则的定义见
            <Link href="/admin/ontology-model" className="ml-1 text-blue-700 hover:underline">
              本体模型
            </Link>
            。
          </>
        }
        actions={
          <label className="flex items-center gap-2 text-xs text-slate-500">
            <span className="shrink-0">企业</span>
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

      {error ? <Notice kind="err">{error}</Notice> : null}
      {!payload ? <p className="text-sm text-slate-500">{error ? '' : '加载中…'}</p> : null}

      {payload ? (
        <>
          <div ref={sceneRef} className="scroll-mt-4">
            <BlueprintScene payload={payload} lens={lens} onOpenLens={openLens} />
          </div>

          {lens ? (
            <section ref={lensRef} className="scroll-mt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm">
                <div className="flex items-baseline gap-3">
                  <h2 className="text-base font-semibold text-slate-900">{LENSES.find(([key]) => key === lens)?.[1]}</h2>
                  <span className="text-xs text-slate-500">
                    {lens === 'graph' && graphLayer ? '当前只显示蓝图中选定的图层，可在图谱工具栏取消过滤。' : ''}
                    来自蓝图底座，可随时收起回到蓝图
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-slate-400">
                    本体 {payload.schemaInfo.ontologyId} v{payload.schemaInfo.version} · {referenceCount} 个参考节点 + {payload.graph.nodes.length - referenceCount} 个企业节点 · 校验问题 {payload.issues.length}
                  </span>
                  <button type="button" onClick={() => openLens(null)} className="rounded-md border border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50">
                    收起
                  </button>
                </div>
              </div>
              {lens === 'maturity' ? <MaturityTab payload={payload} onOpenNode={(id) => openLens('graph', { node: id })} /> : null}
              {lens === 'analysis' ? <AnalysisTab payload={payload} onOpenNode={(id) => openLens('graph', { node: id })} /> : null}
              {lens === 'graph' ? (
                <>
                  <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
                    <h3 className="text-sm font-semibold text-slate-900">企业图谱</h3>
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
                  layerFilter={graphLayer}
                  onClearLayerFilter={() => setGraphLayer(null)}
                />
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
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

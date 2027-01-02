'use client';

// 战略蓝图（企业转型总览页的导航中枢）：把本体图层叠成可旋转的 3D 蓝图——纯 CSS 3D（不依赖 three.js），
// 俯视 / 等轴 / 侧视三种预设视角，鼠标移动有视差、可拖拽旋转；层与层之间的光束是转型主线上的联系（数字为关系数），
// 度量层作为贯穿各层的纵向轴。悬停图层只在右侧「蓝图解读」预览，点击图层则固定解读（鼠标移开不变），
// 解读里可下钻：类型 → 对象 → 在图谱中打开；蓝图的底座是三个观察视角（成熟度 / 优先级 / 图谱），点击才在蓝图下方展开对应内容
import { Fragment, useEffect, useMemo, useRef, useState, type MutableRefObject, type PointerEvent as ReactPointerEvent } from 'react';
import { blueprint, type Blueprint, type BlueprintLayer, type BlueprintLink, type BlueprintType } from './blueprint';
import { maturitySummary } from './MaturityTab';
import { fmt, type Payload } from './types';

/** 蓝图底座上的三个观察视角（与 page.tsx 的视角内容一致） */
export type LensKey = 'maturity' | 'analysis' | 'graph';
export const LENSES: [LensKey, string, string][] = [
  ['maturity', '成熟度视角', '现状与目标'],
  ['analysis', '优先级视角', '先做什么'],
  ['graph', '图谱视角', '对象与关系'],
];
interface Props {
  payload: Payload;
  /** 当前展开的视角（null = 未展开，蓝图下方不显示视角内容） */
  lens: LensKey | null;
  /** 展开某个视角（图谱视角可带图层过滤或直接选中的节点）；传 null 收起 */
  onOpenLens: (lens: LensKey | null, opts?: { layer?: string; node?: string }) => void;
}

/** 图层平面的宽 / 深、层间距、玻璃厚度（px） */
const W = 600;
const D = 320;
const GAP = 52;
const THICK = 10;
/** 底座（三个观察视角）比图层更宽更深，前沿露出在图层之下 */
const BASE_W = 680;
const BASE_D = 440;
const BASE_THICK = 14;
/** 预设视角：俯视（看每层布局）/ 等轴（默认，看层叠与光束）/ 侧视（看层级堆叠） */
const VIEWS = {
  top: { rx: 32, rz: -8 },
  iso: { rx: 54, rz: -28 },
  side: { rx: 74, rz: 0 },
} as const;
type ViewKey = keyof typeof VIEWS;
const VIEW_LABELS: [ViewKey, string][] = [
  ['top', '俯视'],
  ['iso', '等轴'],
  ['side', '侧视'],
];
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** 让文字始终朝向读者的反旋转（抵消场景的 rotateX / rotateZ） */
const billboard = (rx: number, rz: number) => `rotateZ(${-rz}deg) rotateX(${-rx}deg)`;

export function BlueprintScene({ payload, lens, onOpenLens }: Props) {
  const data = useMemo(() => blueprint(payload), [payload]);
  const [view, setView] = useState<ViewKey | null>('iso');
  const [base, setBase] = useState<{ rx: number; rz: number }>(VIEWS.iso);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  /** 悬停预览的图层 / 点击固定的图层（固定优先：固定后鼠标移到别的层，解读不变） */
  const [hover, setHover] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  /** 解读面板里展开到对象清单的类型 */
  const [openType, setOpenType] = useState<string | null>(null);
  const [fit, setFit] = useState(1);
  const [reduced, setReduced] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; rx: number; rz: number } | null>(null);
  /** 本次按下是否拖动过：拖动后的松开不当作点击图层 */
  const moved = useRef(false);

  const angle = { rx: clamp(base.rx + parallax.y * 8, 12, 80), rz: base.rz + parallax.x * 8 };
  const focusKey = pinned ?? hover;
  const focus = data.layers.find((l) => l.key === focusKey) ?? null;

  // 按容器宽度缩放场景；尊重「减少动态效果」系统偏好（关闭视差与浮动）
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => setFit(clamp((el.clientWidth - 24) / 820, 0.45, 1));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => {
      ro.disconnect();
      mq.removeEventListener('change', sync);
    };
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, rx: base.rx, rz: base.rz };
    moved.current = false;
    setDragging(true);
    setParallax({ x: 0, y: 0 });
    // 注意：这里不能立刻 setPointerCapture——捕获后 click 会落到场景容器而不是图层，图层就固定不住；拖动开始后再捕获
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d) {
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 4 && !moved.current) {
        moved.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      // 向上拖更俯视、向下拖更侧视；左右拖绕竖轴旋转
      setBase({ rx: clamp(d.rx + dy * 0.3, 12, 80), rz: clamp(d.rz + dx * 0.3, -80, 20) });
      setView(null);
      return;
    }
    if (reduced) return;
    const r = e.currentTarget.getBoundingClientRect();
    setParallax({ x: (e.clientX - r.left) / r.width - 0.5, y: (e.clientY - r.top) / r.height - 0.5 });
  };
  const endDrag = () => {
    drag.current = null;
    setDragging(false);
  };
  /** 点击图层：固定解读（再点同一层取消）；点到图层上的对象瓦片时直接展开到该类型 */
  const pinLayer = (key: string, type?: string) => {
    if (pinned === key && !type) {
      setPinned(null);
      setOpenType(null);
      return;
    }
    setPinned(key);
    setOpenType(type ?? null);
  };
  const unpin = () => {
    setPinned(null);
    setOpenType(null);
  };
  // 固定后按 Esc 取消
  useEffect(() => {
    if (!pinned) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') unpin();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pinned]);

  const zOf = (key: string) => {
    const i = data.layers.findIndex((l) => l.key === key);
    return i < 0 ? 0 : ((data.layers.length - 1) / 2 - i) * GAP;
  };

  // 底座三个视角的标签：按 3D 锚点每帧同步屏幕位置（直接改样式，不经过 React 状态）
  const anchorRefs = useRef<(HTMLElement | null)[]>([]);
  const labelRefs = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    let raf = 0;
    const sync = () => {
      const b = box.current?.getBoundingClientRect();
      if (b) {
        LENSES.forEach((_, i) => {
          const a = anchorRefs.current[i];
          const l = labelRefs.current[i];
          if (!a || !l) return;
          const r = a.getBoundingClientRect();
          l.style.transform = `translate(${r.left - b.left}px, ${r.top - b.top}px) translate(-50%, -100%)`;
        });
      }
      raf = requestAnimationFrame(sync);
    };
    raf = requestAnimationFrame(sync);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <section aria-label="战略蓝图" className="relative overflow-hidden rounded-2xl border border-slate-800/70 bg-[#0b1020] p-5 text-slate-200 shadow-[0_24px_60px_-24px_rgb(37_99_235/0.45)]">
      <div
        className="pointer-events-none absolute inset-0"
        style={{ backgroundImage: 'radial-gradient(640px 320px at 18% 0%, rgba(99,102,241,0.28), transparent 60%), radial-gradient(520px 280px at 88% 12%, rgba(34,211,238,0.16), transparent 60%)' }}
      />
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage: 'linear-gradient(rgba(148,163,184,0.09) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.09) 1px, transparent 1px)',
          backgroundSize: '32px 32px',
          maskImage: 'radial-gradient(ellipse at center, black 30%, transparent 72%)',
          WebkitMaskImage: 'radial-gradient(ellipse at center, black 30%, transparent 72%)',
        }}
      />

      <div className="relative">
        <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 max-w-3xl">
            <div className="text-[11px] font-medium uppercase tracking-[0.22em] text-cyan-300/80">Strategic Blueprint · 战略蓝图</div>
            <h2 className="mt-1 text-lg font-semibold tracking-tight text-white">一张蓝图统领转型：{payload.enterprise.name} 从动因到交付</h2>
            <p className="mt-1 text-[13px] leading-relaxed text-slate-400">
              本体的六个图层叠成战略蓝图：层上是企业的转型对象（实心为本企业、空心为参考库模板），层间光束是转型主线上的联系。悬停图层预览解读，点击图层固定解读并下钻到对象；蓝图底座上的三个视角（成熟度 / 优先级 / 图谱）点击后才在下方展开对应内容。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="segmented segmented-dark">
              {VIEW_LABELS.map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={view === k}
                  onClick={() => {
                    setView(k);
                    setBase(VIEWS[k]);
                    setParallax({ x: 0, y: 0 });
                  }}
                >
                  {label}
                </button>
              ))}
            </span>
            <span className="text-[11px] text-slate-500">拖拽旋转 · 悬停预览 · 点击固定</span>
          </div>
        </header>

        {/* 解读面板只在足够宽时才放到蓝图右侧：场景列太窄时蓝图会被缩得太小、底座标签互相重叠 */}
        <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0">
            <div
              ref={box}
              className="relative h-[500px] cursor-grab touch-pan-y select-none active:cursor-grabbing"
              style={{ perspective: '1800px' }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onPointerLeave={() => setParallax({ x: 0, y: 0 })}
              onClick={(e) => {
                // 统一在场景上处理点击：点到图层 → 固定解读（点到对象瓦片时直接展开该类型）；点到空白处取消固定；拖动过的不算点击
                if (moved.current) return;
                const layerEl = (e.target as HTMLElement).closest<HTMLElement>('[data-layer]');
                if (layerEl?.dataset.layer) {
                  const tile = (e.target as HTMLElement).closest<HTMLElement>('[data-type]');
                  pinLayer(layerEl.dataset.layer, tile?.dataset.type);
                } else {
                  const lensEl = (e.target as HTMLElement).closest<HTMLElement>('[data-lens]');
                  if (lensEl?.dataset.lens) onOpenLens(lens === lensEl.dataset.lens ? null : (lensEl.dataset.lens as LensKey));
                  else unpin();
                }
              }}
            >
              <div className={`absolute inset-0 ${reduced ? '' : 'blueprint-float'}`} style={{ transformStyle: 'preserve-3d' }}>
                <div
                  className="absolute left-1/2 top-[38%]"
                  style={{
                    transformStyle: 'preserve-3d',
                    transform: `scale(${fit}) rotateX(${angle.rx}deg) rotateZ(${angle.rz}deg)`,
                    transition: dragging ? 'none' : 'transform 600ms cubic-bezier(.2,.8,.2,1)',
                  }}
                >
                  <BasePlate z={zOf(data.layers[data.layers.length - 1].key) - 36} lens={lens} dim={focusKey !== null} anchorRefs={anchorRefs} />
                  {data.layers.map((layer) => (
                    <Plane
                      key={layer.key}
                      layer={layer}
                      z={zOf(layer.key)}
                      angle={angle}
                      highlighted={focusKey === layer.key}
                      hovered={hover === layer.key}
                      dim={focusKey !== null && focusKey !== layer.key}
                      onEnter={() => setHover(layer.key)}
                      onLeave={() => setHover((h) => (h === layer.key ? null : h))}
                      onPick={(type) => pinLayer(layer.key, type)}
                      onUnpin={unpin}
                    />
                  ))}
                  {data.links.map((link) => (
                    <Beam key={link.key} link={link} zFrom={zOf(link.from)} zTo={zOf(link.to)} angle={angle} dim={focusKey !== null && focusKey !== link.from && focusKey !== link.to} />
                  ))}
                  {data.axis ? <Axis name={data.axis.name} count={data.axis.count + data.axis.ref} zBottom={zOf(data.layers[data.layers.length - 1].key)} zTop={zOf(data.layers[0].key)} zs={data.layers.map((l) => zOf(l.key))} angle={angle} /> : null}
                </div>
              </div>
              {/* 底座三个视角的标签（覆盖在 3D 之上，位置由锚点同步；点击冒泡到场景统一处理） */}
              {LENSES.map(([id, label, sub], i) => {
                const active = lens === id;
                return (
                  <div
                    key={id}
                    ref={(el) => {
                      labelRefs.current[i] = el;
                    }}
                    data-lens={id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={active}
                    aria-label={`${label}：${sub}，点击${active ? '收起' : '展开'}`}
                    className="absolute left-0 top-0 z-10 cursor-pointer rounded-lg border px-3.5 py-2 text-center transition-opacity duration-300"
                    style={{
                      opacity: lens !== null && !active ? 0.5 : 1,
                      borderColor: active ? 'rgba(34,211,238,0.85)' : 'rgba(148,163,184,0.45)',
                      background: 'rgba(2,6,23,0.94)',
                      boxShadow: active ? '0 0 18px rgba(34,211,238,0.45)' : '0 0 10px rgba(2,6,23,0.6)',
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenLens(lens === id ? null : id);
                      }
                    }}
                  >
                    <div className="text-[13px] font-semibold" style={{ color: active ? '#a5f3fc' : '#e2e8f0' }}>
                      {label}
                      <span className="ml-1.5 text-[10px] font-normal text-slate-500">{active ? '已展开' : '点击展开'}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">{sub}</div>
                  </div>
                );
              })}
            </div>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <i className="inline-block h-1.5 w-1.5 rounded-full bg-cyan-300" /> 本企业对象（能力点按现状等级着色：L1 红 → L5 绿）
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="inline-block h-1.5 w-1.5 rounded-full border border-slate-400" /> 参考库模板
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="inline-block h-3 w-[3px] rounded bg-cyan-300/90" /> 层间主线联系，数字为关系数
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="inline-block h-3 w-3 rounded-sm border border-slate-400/70 bg-slate-700/60" /> 底座 = 三个观察视角，点击展开
              </span>
              <span className="ml-auto tabular-nums">
                蓝图实例化 {data.total ? Math.round((data.own / data.total) * 100) : 0}%（本企业 {data.own} / 含参考库 {data.total} 个对象）
              </span>
            </p>
          </div>

          <aside className="flex min-w-0 flex-col gap-3">
            <section className="flex max-h-[500px] flex-col rounded-xl border border-white/10 bg-white/[0.04]">
              <div className="flex items-center justify-between gap-2 px-4 pt-4">
                <h3 className="text-sm font-semibold text-white">{focus ? `L${focus.index} ${focus.name}` : '蓝图解读'}</h3>
                {focus ? (
                  pinned === focus.key ? (
                    <button type="button" onClick={unpin} className="shrink-0 rounded-md border border-cyan-300/40 px-2 py-0.5 text-[11px] text-cyan-200 hover:bg-cyan-300/10" title="取消固定（Esc）">
                      已固定 · 取消
                    </button>
                  ) : (
                    <button type="button" onClick={() => pinLayer(focus.key)} className="shrink-0 rounded-md border border-white/15 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-white/10">
                      点击固定
                    </button>
                  )
                ) : (
                  <span className="text-[11px] text-slate-500">悬停预览 · 点击固定</span>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                {focus ? (
                  <LayerDetail layer={focus} payload={payload} pinned={pinned === focus.key} openType={openType} onToggleType={(key) => setOpenType((t) => (t === key ? null : key))} onOpenLens={onOpenLens} />
                ) : (
                  <Overview data={data} payload={payload} lens={lens} onOpenLens={onOpenLens} />
                )}
              </div>
            </section>
            <p className="px-1 text-[11px] leading-relaxed text-slate-500">蓝图的底座是三个观察视角：点击底座上的视角，才在蓝图下方展开对应内容（再点一次收起）；解读中的关键数与转型主线环节也可直接打开对应视角。</p>
          </aside>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2">
          <span className="shrink-0 text-[11px] font-medium tracking-wider text-slate-500">转型主线</span>
          {data.spine.map((s, i) => (
            <Fragment key={s.key}>
              {i > 0 ? <span className="blueprint-line h-px w-5 shrink-0" /> : null}
              <button
                type="button"
                className="flex shrink-0 items-baseline gap-1.5 rounded-md px-1.5 py-1 transition hover:bg-white/10"
                title={`${s.sub ?? s.label} · 点击在图谱中查看`}
                onClick={() => {
                  const layer = SPINE_LAYER[s.key];
                  onOpenLens('graph', layer ? { layer } : undefined);
                }}
              >
                <span className="text-xs text-slate-300">{s.label}</span>
                <span className="text-sm font-semibold tabular-nums text-white">{s.count}</span>
                {s.ref ? <span className="text-[10px] tabular-nums text-slate-500" title="参考库模板数">+{s.ref}</span> : null}
              </button>
            </Fragment>
          ))}
        </div>
      </div>
    </section>
  );
}

/** 转型主线各环节所在的图层（点击环节在图谱中按该层查看） */
const SPINE_LAYER: Record<string, string> = {
  driver: 'driver',
  assessment: 'driver',
  goal: 'driver',
  capability: 'business',
  foundation: 'solution',
  initiative: 'change',
  project: 'change',
  deliverable: 'consulting',
};

/** 底座：蓝图的基座，三个观察视角（成熟度 / 优先级 / 图谱）是蓝图的内容要素——点击才在蓝图下方展开对应内容。
 *  3D 平面上「立起来」的标签在浏览器里命中测试不可靠（点不中），所以每段只放一个锚点，真正的标签由场景按锚点的屏幕位置覆盖绘制 */
function BasePlate({ z, lens, dim, anchorRefs }: { z: number; lens: LensKey | null; dim: boolean; anchorRefs: MutableRefObject<(HTMLElement | null)[]> }) {
  const segW = BASE_W / LENSES.length;
  const side = 'absolute';
  const sideStyle = { background: 'linear-gradient(180deg, rgba(30,41,59,0.95), rgba(2,6,23,0.98))', boxShadow: 'inset 0 0 0 1px rgba(103,232,249,0.2)' };
  return (
    <div className="absolute" style={{ left: -BASE_W / 2, top: -BASE_D / 2 + 60, width: BASE_W, height: BASE_D, transform: `translateZ(${z}px)`, transformStyle: 'preserve-3d' }}>
      {/* 底座面：深色基座 + 细网格 */}
      <div
        className="absolute inset-0 rounded-2xl"
        style={{
          opacity: dim ? 0.75 : 1,
          background: 'linear-gradient(180deg, rgba(15,23,42,0.94), rgba(2,6,23,0.97))',
          boxShadow: 'inset 0 0 0 1px rgba(103,232,249,0.28), 0 0 70px rgba(34,211,238,0.14)',
          backgroundImage: 'linear-gradient(rgba(103,232,249,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(103,232,249,0.08) 1px, transparent 1px), linear-gradient(180deg, rgba(15,23,42,0.94), rgba(2,6,23,0.97))',
          backgroundSize: '34px 34px, 34px 34px, 100% 100%',
        }}
      />
      {/* 四个侧面：底座厚度 */}
      <div className={side} style={{ ...sideStyle, left: 0, right: 0, top: '100%', height: BASE_THICK, transformOrigin: 'top', transform: 'rotateX(90deg)' }} />
      <div className={side} style={{ ...sideStyle, left: 0, right: 0, bottom: '100%', height: BASE_THICK, transformOrigin: 'bottom', transform: 'rotateX(90deg)' }} />
      <div className={side} style={{ ...sideStyle, top: 0, bottom: 0, right: '100%', width: BASE_THICK, transformOrigin: 'right', transform: 'rotateY(-90deg)' }} />
      <div className={side} style={{ ...sideStyle, top: 0, bottom: 0, left: '100%', width: BASE_THICK, transformOrigin: 'left', transform: 'rotateY(90deg)' }} />
      {/* 三个视角：各占底座三分之一（可点击的面），标签由场景覆盖绘制 */}
      {LENSES.map(([id], i) => {
        const active = lens === id;
        const anyActive = lens !== null;
        return (
          <div
            key={id}
            data-lens={id}
            className="absolute cursor-pointer transition-opacity duration-300"
            style={{
              left: i * segW + 10,
              top: 10,
              width: segW - 20,
              height: BASE_D - 20,
              opacity: anyActive && !active ? 0.45 : 1,
              background: active ? 'rgba(34,211,238,0.14)' : 'rgba(148,163,184,0.04)',
              boxShadow: `inset 0 0 0 1px ${active ? 'rgba(34,211,238,0.75)' : 'rgba(148,163,184,0.16)'}`,
            }}
          >
            {/* 分隔线 */}
            {i > 0 ? <i className="absolute inset-y-3 left-0 w-px bg-slate-500/30" /> : null}
            {/* 视角的标志性图形：用三色小点阵示意该视角看到的内容 */}
            <span className="pointer-events-none absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 opacity-70">
              {Array.from({ length: 6 }, (_, k) => (
                <i
                  key={k}
                  className="inline-block h-2 w-2 rounded-sm"
                  style={{
                    background: id === 'maturity' ? ['#f87171', '#fb923c', '#facc15', '#a3e635', '#34d399', '#22d3ee'][k] : id === 'analysis' ? (k < 2 ? '#f87171' : k < 4 ? '#facc15' : '#34d399') : '#22d3ee',
                    opacity: id === 'graph' ? (k % 2 ? 0.45 : 0.9) : 0.9,
                  }}
                />
              ))}
            </span>
            {/* 标签锚点：场景按它的屏幕位置覆盖绘制始终朝向读者的标签 */}
            <i ref={(el) => { anchorRefs.current[i] = el; }} className="absolute bottom-5 left-1/2 h-px w-px" />
          </div>
        );
      })}
    </div>
  );
}

/** 图层：一块玻璃板（带四个侧面）+ 上的对象瓦片 + 始终朝向读者的层标签；鼠标点击由场景统一处理，这里只响应键盘 */
function Plane({
  layer,
  z,
  angle,
  highlighted,
  hovered,
  dim,
  onEnter,
  onLeave,
  onPick,
  onUnpin,
}: {
  layer: BlueprintLayer;
  z: number;
  angle: { rx: number; rz: number };
  highlighted: boolean;
  hovered: boolean;
  dim: boolean;
  onEnter: () => void;
  onLeave: () => void;
  /** 选中图层（键盘 Enter / 空格） */
  onPick: (type?: string) => void;
  onUnpin: () => void;
}) {
  const a = layer.accent;
  const cols = layer.types.length <= 3 ? 3 : 4;
  const lit = highlighted || hovered;
  const face = 'absolute transition-opacity duration-300';
  const faceStyle = { background: 'linear-gradient(180deg, rgba(51,65,85,0.95), rgba(15,23,42,0.7))', boxShadow: `inset 0 0 0 1px ${a}55`, opacity: dim ? 0.3 : lit ? 1 : 0.8 };
  return (
    <div
      data-layer={layer.key}
      role="button"
      tabIndex={0}
      aria-pressed={highlighted}
      aria-label={`L${layer.index} ${layer.name}，本企业 ${layer.count} 个对象${layer.ref ? `，参考库 ${layer.ref} 个模板` : ''}，点击固定解读`}
      className="absolute cursor-pointer outline-none"
      style={{ left: -W / 2, top: -D / 2, width: W, height: D, transform: `translateZ(${z}px)`, transformStyle: 'preserve-3d' }}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      onFocus={onEnter}
      onBlur={onLeave}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPick();
        } else if (e.key === 'Escape') {
          onUnpin();
        }
      }}
    >
      {/* 玻璃层面：层色渐变 + 细网格 + 发光描边 */}
      <div
        className="absolute inset-0 rounded-xl transition-opacity duration-300"
        style={{
          opacity: dim ? 0.4 : lit ? 1 : 0.75,
          background: `linear-gradient(135deg, ${a}3d, ${a}1f 45%, rgba(15,23,42,0.72))`,
          boxShadow: lit ? `inset 0 0 0 1px ${a}, 0 0 36px ${a}66, inset 0 0 80px ${a}26` : `inset 0 0 0 1px ${a}73, 0 0 24px ${a}33, inset 0 0 60px ${a}14`,
          backgroundImage: `linear-gradient(${a}2e 1px, transparent 1px), linear-gradient(90deg, ${a}2e 1px, transparent 1px), linear-gradient(135deg, ${a}3d, ${a}1f 45%, rgba(15,23,42,0.72))`,
          backgroundSize: '30px 30px, 30px 30px, 100% 100%',
        }}
      />
      {/* 四个侧面：让图层有玻璃厚度感 */}
      <div className={face} style={{ ...faceStyle, left: 0, right: 0, top: '100%', height: THICK, transformOrigin: 'top', transform: 'rotateX(90deg)' }} />
      <div className={face} style={{ ...faceStyle, left: 0, right: 0, bottom: '100%', height: THICK, transformOrigin: 'bottom', transform: 'rotateX(90deg)' }} />
      <div className={face} style={{ ...faceStyle, top: 0, bottom: 0, right: '100%', width: THICK, transformOrigin: 'right', transform: 'rotateY(-90deg)' }} />
      <div className={face} style={{ ...faceStyle, top: 0, bottom: 0, left: '100%', width: THICK, transformOrigin: 'left', transform: 'rotateY(90deg)' }} />
      {/* 对象瓦片 */}
      <div className="absolute inset-x-3 bottom-11 top-3 grid gap-2 transition-opacity duration-300" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, opacity: dim ? 0.45 : 1 }}>
        {layer.types.map((t) => (
          <Tile key={t.key} t={t} />
        ))}
      </div>
      {/* 层标签（反旋转，始终可读） */}
      <div className="pointer-events-none absolute bottom-1.5 left-3 transition-opacity duration-300" style={{ transform: billboard(angle.rx, angle.rz), opacity: dim ? 0.55 : 1 }}>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-medium" style={{ borderColor: `${a}99`, background: 'rgba(2,6,23,0.88)', color: a, boxShadow: `0 0 14px ${a}40` }}>
          L{layer.index} {layer.name}
          <span className="font-normal text-slate-400">· {layer.question}</span>
          <span className="font-normal tabular-nums text-slate-300">{layer.count}</span>
        </span>
      </div>
    </div>
  );
}

/** 对象瓦片：类型名 + 本企业数量 + 对象点（实心本企业 / 空心参考库），有能力评估的附现状 → 目标 */
function Tile({ t }: { t: BlueprintType }) {
  const dots = t.heat?.slice(0, 12) ?? Array.from({ length: Math.min(t.count, 12) }, () => t.color);
  const refDots = Math.min(t.ref, 6);
  return (
    <div data-type={t.key} title={`${t.name}：本企业 ${t.count} 个${t.ref ? `，参考库 ${t.ref} 个模板` : ''} · 点击在解读中展开`} className="min-w-0 rounded-md border px-2 py-1.5" style={{ borderColor: `${t.color}59`, background: 'rgba(15,23,42,0.82)', boxShadow: `inset 2px 0 0 ${t.color}` }}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-[11px] text-slate-300">{t.name}</span>
        <span className="text-base font-semibold leading-none tabular-nums text-white">{t.count}</span>
      </div>
      <div className="mt-1 flex items-center gap-[3px]">
        {dots.map((c, i) => (
          <i key={i} className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: c }} />
        ))}
        {t.count > 12 ? <span className="text-[9px] tabular-nums text-slate-400">+{t.count - 12}</span> : null}
        {Array.from({ length: refDots }, (_, i) => (
          <i key={`r${i}`} className="ml-[1px] inline-block h-1.5 w-1.5 rounded-full border" style={{ borderColor: t.color }} />
        ))}
        {t.ref > 6 ? <span className="text-[9px] tabular-nums text-slate-500">+{t.ref - 6}</span> : null}
        {dots.length === 0 && refDots === 0 ? <span className="text-[9px] text-slate-600">尚无对象</span> : null}
      </div>
      {t.maturity ? (
        <div className="mt-0.5 text-[9px] tabular-nums text-slate-400">
          现状 {t.maturity.current.toFixed(1)} → 目标 {t.maturity.target.toFixed(1)}
        </div>
      ) : null}
    </div>
  );
}

/** 层间光束：两条交叉的发光窄面（任何视角都可见），底部落点、顶部光环与中点的关系数标签 */
function Beam({ link, zFrom, zTo, angle, dim }: { link: BlueprintLink; zFrom: number; zTo: number; angle: { rx: number; rz: number }; dim: boolean }) {
  const h = Math.abs(zTo - zFrom);
  const zLow = Math.min(zFrom, zTo);
  const x = (link.x / 100 - 0.5) * W;
  const y = (link.y / 100 - 0.5) * D;
  const up = zTo > zFrom ? 'beam-up' : '';
  return (
    <div className="pointer-events-none absolute transition-opacity duration-300" style={{ left: x, top: y, transformStyle: 'preserve-3d', opacity: dim ? 0.2 : 1 }}>
      <div className={`absolute beam-flow ${up}`} style={{ left: -2, top: -h, width: 4, height: h, transformOrigin: '50% 100%', transform: `translateZ(${zLow}px) rotateX(-90deg)` }} />
      <div className={`absolute beam-flow-x ${up}`} style={{ left: 0, top: -2, width: h, height: 4, transformOrigin: '0 50%', transform: `translateZ(${zLow}px) rotateY(-90deg)` }} />
      <i className="absolute rounded-full" style={{ left: -4, top: -4, width: 8, height: 8, background: 'rgba(103,232,249,0.9)', boxShadow: '0 0 10px rgba(103,232,249,0.8)', transform: `translateZ(${zLow}px)` }} />
      <i className="absolute rounded-full border border-cyan-200" style={{ left: -5, top: -5, width: 10, height: 10, boxShadow: '0 0 10px rgba(103,232,249,0.6)', transform: `translateZ(${zLow + h}px)` }} />
      <div className="absolute" style={{ transform: `translateZ(${zLow + h / 2}px) ${billboard(angle.rx, angle.rz)}` }}>
        <span className="-translate-x-1/2 whitespace-nowrap rounded border border-cyan-300/30 bg-[#0b1020]/90 px-1.5 py-px text-[10px] text-cyan-100">
          {link.label} <b className="font-semibold tabular-nums text-white">{link.count}</b>
        </span>
      </div>
    </div>
  );
}

/** 度量层：贯穿所有图层的纵向轴线（两条交叉窄面 + 各层刻度），顶端标签 */
function Axis({ name, count, zBottom, zTop, zs, angle }: { name: string; count: number; zBottom: number; zTop: number; zs: number[]; angle: { rx: number; rz: number } }) {
  const low = zBottom - 24;
  const h = zTop + 30 - low;
  const style = { background: 'repeating-linear-gradient(180deg, rgba(203,213,225,0.8) 0 4px, transparent 4px 9px)', opacity: 0.7 };
  return (
    <div className="pointer-events-none absolute" style={{ left: W / 2 + 40, top: 0, transformStyle: 'preserve-3d' }}>
      <div className="absolute" style={{ ...style, left: -0.5, top: -h, width: 1, height: h, transformOrigin: '50% 100%', transform: `translateZ(${low}px) rotateX(-90deg)` }} />
      <div className="absolute" style={{ ...style, left: 0, top: -0.5, width: h, height: 1, transformOrigin: '0 50%', transform: `translateZ(${low}px) rotateY(-90deg)` }} />
      {zs.map((z, i) => (
        <i key={i} className="absolute rounded-full bg-slate-300" style={{ left: -2, top: -2, width: 4, height: 4, transform: `translateZ(${z}px)` }} />
      ))}
      <div className="absolute" style={{ transform: `translateZ(${zTop + 30}px) ${billboard(angle.rx, angle.rz)}` }}>
        <span className="-translate-x-1/2 whitespace-nowrap rounded border border-slate-400/40 bg-[#0b1020]/90 px-1.5 py-px text-[10px] text-slate-200">
          {name} · 指标 <b className="font-semibold tabular-nums text-white">{count}</b>
        </span>
      </div>
    </div>
  );
}

/** 图层的解读：说明 + 与其它层的主线联系 + 各类型对象（点击展开到对象清单，点对象在图谱中打开）+ 在图谱中按此层查看 */
function LayerDetail({
  layer,
  payload,
  pinned,
  openType,
  onToggleType,
  onOpenLens,
}: {
  layer: BlueprintLayer;
  payload: Payload;
  pinned: boolean;
  openType: string | null;
  onToggleType: (key: string) => void;
  onOpenLens: Props['onOpenLens'];
}) {
  const links = useMemo(() => blueprint(payload).links.filter((l) => l.from === layer.key || l.to === layer.key), [payload, layer.key]);
  const layerName = (key: string) => payload.schema.layers.find((l) => l.key === key)?.name ?? key;
  return (
    <div className="mt-2">
      <p className="text-xs leading-relaxed text-slate-400">{layer.description}</p>

      {links.length ? (
        <div className="mt-3">
          <div className="text-[11px] font-medium tracking-wider text-slate-500">与其它层的主线联系</div>
          <ul className="mt-1 space-y-1">
            {links.map((l) => {
              const inbound = l.to === layer.key;
              return (
                <li key={l.key} className="flex items-center justify-between gap-2 rounded-md border border-white/10 bg-slate-900/60 px-2 py-1 text-[11px]">
                  <span className="min-w-0 truncate text-slate-300">
                    <span className="text-slate-500">{inbound ? '←' : '→'}</span> {l.label}
                    <span className="text-slate-500">
                      （{inbound ? '来自' : '流向'}
                      {layerName(inbound ? l.from : l.to)}）
                    </span>
                  </span>
                  <b className="shrink-0 tabular-nums text-white">{l.count}</b>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div className="mt-3">
        <div className="text-[11px] font-medium tracking-wider text-slate-500">对象构成 · 点击类型展开清单</div>
        <ul className="mt-1 space-y-1">
          {layer.types.map((t) => {
            const open = openType === t.key;
            // 本企业对象排前，参考库模板排后，各按名称排序
            const nodes = payload.graph.nodes
              .filter((n) => n.type === t.key)
              .sort((a, b) => Number(a.enterpriseId === null) - Number(b.enterpriseId === null) || a.name.localeCompare(b.name, 'zh-CN'));
            const shown = nodes.slice(0, 30);
            return (
              <li key={t.key} className="rounded-md border border-white/10 bg-slate-900/60">
                <button type="button" onClick={() => onToggleType(t.key)} aria-expanded={open} className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left hover:bg-white/5" style={{ opacity: t.count + t.ref === 0 ? 0.6 : 1 }}>
                  <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-slate-300">
                    <i className="inline-block h-2 w-2 shrink-0 rounded-sm" style={{ background: t.color }} />
                    <span className="truncate">{t.name}</span>
                  </span>
                  <span className="flex shrink-0 items-baseline gap-1 tabular-nums">
                    {t.maturity ? <span className="text-[10px] text-slate-500">{t.maturity.current.toFixed(1)} → {t.maturity.target.toFixed(1)}</span> : null}
                    {t.ref ? <span className="text-[10px] text-slate-500">+{t.ref} 参考</span> : null}
                    <b className="text-sm font-semibold text-white">{t.count}</b>
                    <span className="ml-0.5 text-[10px] text-slate-500">{open ? '▴' : '▾'}</span>
                  </span>
                </button>
                {open ? (
                  <ul className="max-h-40 space-y-0.5 overflow-y-auto border-t border-white/10 px-2 py-1.5">
                    {shown.map((n) => (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() => onOpenLens('graph', { node: n.id })}
                          className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-0.5 text-left text-[11px] hover:bg-white/10"
                          title="在图谱中打开"
                        >
                          <span className={`min-w-0 truncate ${n.enterpriseId === null ? 'text-slate-500' : 'text-slate-200'}`}>{n.name}</span>
                          <span className="shrink-0 text-[10px] text-slate-500">
                            {n.enterpriseId === null ? '模板' : n.maturity ? `L${Math.max(1, Math.min(5, Math.floor(n.maturity.current)))}` : ''}
                          </span>
                        </button>
                      </li>
                    ))}
                    {nodes.length > shown.length ? <li className="px-1.5 pt-0.5 text-[10px] text-slate-500">还有 {nodes.length - shown.length} 个，在图谱中查看全部</li> : null}
                    {nodes.length === 0 ? <li className="px-1.5 py-0.5 text-[10px] text-slate-500">尚无对象</li> : null}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-slate-500">
        <span className="tabular-nums">
          本企业 {layer.count} 个对象{layer.ref ? ` · 参考库 ${layer.ref} 个模板` : ''}
          {pinned ? '' : ' · 悬停预览中'}
        </span>
        <button type="button" onClick={() => onOpenLens('graph', { layer: layer.key })} className="shrink-0 font-medium text-cyan-300 hover:underline">
          在图谱中查看此层 →
        </button>
      </div>
    </div>
  );
}

/** 整体解读：成熟度、优先级、价值与回报、校验的关键数（点任一项打开对应视角） */
function Overview({ data, payload, lens, onOpenLens }: { data: Blueprint; payload: Payload; lens: LensKey | null; onOpenLens: Props['onOpenLens'] }) {
  const maturity = maturitySummary(payload);
  const m = payload.views.matrix;
  const v = payload.views.value.summary;
  const roi = payload.views.roi;
  const broken = v.outcomes - v.addressed;
  const quick = m.filter((e) => e.quadrant === '速赢').length;
  const key = m.filter((e) => e.quadrant === '重点攻关').length;
  const cells: [LensKey, string, string, string, string][] = [
    ['maturity', '整体成熟度', maturity?.assessed ? maturity.current.toFixed(1) : '—', maturity?.assessed ? `${maturity.level} · ${maturity.assessed} 个能力已评估` : '尚无能力参与评估', 'text-sky-300'],
    ['analysis', '优先推进', String(quick + key), `速赢 ${quick} · 重点攻关 ${key}`, 'text-emerald-300'],
    ['analysis', '价值链断点', String(broken), broken ? `${broken} 项成效没有举措贡献` : '每项成效都有举措贡献', broken ? 'text-rose-300' : 'text-emerald-300'],
    ['analysis', '组合 NPV（万元）', fmt(roi.npv), `投资 ${fmt(roi.investment)} · 年净收益 ${fmt(roi.annualNet)}`, 'text-cyan-300'],
    ['analysis', '交付物已出文件', `${v.delivered} / ${v.deliverables}`, v.deliverables ? `共 ${v.projects} 个项目` : '尚未定义交付物', v.delivered < v.deliverables ? 'text-amber-300' : 'text-emerald-300'],
    ['graph', '校验问题', String(payload.issues.length), payload.issues.length ? '到「复盘与校验」定位修复' : '整图符合本体规则', payload.issues.length ? 'text-amber-300' : 'text-emerald-300'],
  ];
  return (
    <div className="mt-2">
      <p className="text-xs leading-relaxed text-slate-400">
        蓝图共 {data.layers.length} 个图层、{data.own} 个本企业对象（参考库 {data.total - data.own} 个模板），层间 {data.links.reduce((s, l) => s + l.count, 0)} 条主线联系。点击图层固定解读并下钻到对象，或从下方选择视角：
      </p>
      <div className="mt-3 grid grid-cols-2 gap-1.5">
        {cells.map(([href, label, value, sub, tone], i) => (
          <button key={i} type="button" onClick={() => onOpenLens(href)} className="rounded-md border border-white/10 bg-slate-900/60 px-2.5 py-2 text-left transition hover:border-cyan-300/40 hover:bg-slate-900/80">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] text-slate-400">{label}</span>
              {lens === href ? <span className="text-[9px] text-cyan-300">正在看</span> : null}
            </div>
            <div className={`mt-0.5 text-lg font-semibold leading-none tabular-nums ${tone}`}>{value}</div>
            <div className="mt-1 text-[10px] leading-snug text-slate-500">{sub}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

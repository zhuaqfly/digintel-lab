'use client';

// 新建咨询项目：第 1 步默认用「咨询旅程轴」选型（横轴串联交付形态，主题配色，显示各类型在管项目数），
// 可切换回「主题 × 交付形态」矩阵；右侧固定已选类型摘要；全宽布局
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { PageHeader } from '@/components/shell/PageHeader';
import ProjectJourney, { ENGAGEMENT_MODELS, engagementLabel, type JourneyProject } from '@/components/projects/project-journey';

interface TypeRow {
  id: string;
  name: string;
  engagementModel: string;
  domain: { id: string; name: string; sortOrder?: number };
  secondaryDomains: { id: string; name: string }[];
  lifecycle: { id: string; version: string };
  typicalScope: string;
  stagesCount: number;
  /** 模板门禁：hint Skill 评测未全部通过时不能启动项目 */
  gate: { ok: boolean; reasons: string[] };
}

interface StagePlan {
  stageKey: string;
  name: string;
  position: number;
  required: boolean;
  activities: { key: string; name: string }[];
  gates: { rule: string; severity: string }[];
  expectedDeliverables: string[];
}

const PROFILE_FIELDS: { key: string; label: string; placeholder: string; textarea?: boolean }[] = [
  { key: 'client', label: '客户名称', placeholder: '某制造集团' },
  { key: 'industry', label: '所属行业', placeholder: '离散制造' },
  { key: 'revenue', label: '营收规模', placeholder: '约 120 亿元' },
  { key: 'employees', label: '员工规模', placeholder: '约 2 万人' },
  { key: 'systems', label: '核心系统现状', placeholder: 'ERP、MES、OA 各一套，CRM 两套', textarea: true },
  { key: 'dataStatus', label: '数据现状', placeholder: '无统一主数据，报表以手工为主', textarea: true },
  { key: 'painPoints', label: '核心痛点', placeholder: '经营决策缺少可信数据支撑', textarea: true },
  { key: 'goals', label: '项目目标', placeholder: '三年内建成集团级数据治理体系', textarea: true },
  { key: 'constraints', label: '约束条件', placeholder: '预算 300 万，6 个月内完成' },
];

export default function NewProjectPage() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [view, setView] = useState<'journey' | 'matrix'>('journey');
  const [types, setTypes] = useState<TypeRow[]>([]);
  const [projects, setProjects] = useState<JourneyProject[]>([]);
  const [typeId, setTypeId] = useState('');
  const [detail, setDetail] = useState<{ stages: StagePlan[]; gate?: { ok: boolean; reasons: string[] } } | null>(null);
  const [name, setName] = useState('');
  const [profile, setProfile] = useState<Record<string, string>>({});
  const [enterprises, setEnterprises] = useState<{ id: string; name: string; industry: string }[]>([]);
  const [enterpriseId, setEnterpriseId] = useState('');
  const [skipped, setSkipped] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    // 预选：/projects/new?type=<id>（来自旅程轴 / 卡片「+」）；/projects/new?enterprise=<id>（来自企业图谱「评估 → 行动」的「去立项」）
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get('type');
    const wantedEnt = params.get('enterprise');
    Promise.all([fetch('/api/project-types').then((r) => r.json()), fetch('/api/projects').then((r) => r.json()), fetch('/api/ontology/enterprises').then((r) => r.json()).catch(() => ({ enterprises: [] }))])
      .then(([t, p, e]) => {
        setTypes(t.types ?? []);
        setProjects(p.projects ?? []);
        const list: { id: string; name: string; industry: string }[] = e.enterprises ?? [];
        setEnterprises(list);
        if (wanted && (t.types ?? []).some((x: TypeRow) => x.id === wanted)) setTypeId(wanted);
        if (wantedEnt && list.some((x) => x.id === wantedEnt)) applyEnterprise(wantedEnt, list);
      })
      .catch((e) => setError(e.message));
  }, []);

  /** 关联企业后用企业画像预填客户名称与行业（已填写的保留） */
  function applyEnterprise(id: string, list: { id: string; name: string; industry: string }[]) {
    setEnterpriseId(id);
    const ent = list.find((x) => x.id === id);
    if (!ent) return;
    setProfile((cur) => ({ ...cur, client: cur.client?.trim() ? cur.client : ent.name, industry: cur.industry?.trim() ? cur.industry : ent.industry }));
  }
  function linkEnterprise(id: string) {
    applyEnterprise(id, enterprises);
  }

  // 切换步骤时回到顶部（页面在 <main> 内滚动）
  useEffect(() => {
    document.querySelector('main')?.scrollTo({ top: 0 });
  }, [step]);

  useEffect(() => {
    if (!typeId) return;
    fetch(`/api/project-types/${typeId}`)
      .then((r) => r.json())
      .then((d) => setDetail(d))
      .catch((e) => setError(e.message));
  }, [typeId]);

  /** 主题 × 形态矩阵：行按能力目录 sort_order 排序（转型战略与顶层规划在最上），列按旅程顺序 */
  const matrix = useMemo(() => {
    const inbound: Record<string, number> = {}; // 被其他类型列为次要主题的次数（仅用于展示）
    types.forEach((t) => t.secondaryDomains.forEach((d) => (inbound[d.id] = (inbound[d.id] ?? 0) + 1)));
    const byDomain = new Map<string, { id: string; name: string; count: number; inbound: number; sortOrder?: number }>();
    types.forEach((t) => {
      const e = byDomain.get(t.domain.id);
      if (e) e.count += 1;
      else byDomain.set(t.domain.id, { id: t.domain.id, name: t.domain.name, count: 1, inbound: inbound[t.domain.id] ?? 0, sortOrder: t.domain.sortOrder });
    });
    const domains = [...byDomain.values()].sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name, 'zh-CN'));
    const isStage = (k: string) => !ENGAGEMENT_MODELS.find((m) => m.key === k)?.crossCutting;
    const known = ENGAGEMENT_MODELS.map((m) => m.key).filter((k) => isStage(k) && types.some((t) => t.engagementModel === k));
    const extra = [...new Set(types.map((t) => t.engagementModel))].filter((k) => isStage(k) && !known.includes(k));
    return { models: [...known, ...extra], domains };
  }, [types]);
  /** 贯穿服务（培训赋能 / 售前支持等）：矩阵中单独成行，不占形态列 */
  const crossCutting = useMemo(() => types.filter((t) => ENGAGEMENT_MODELS.find((m) => m.key === t.engagementModel)?.crossCutting), [types]);

  const selected = useMemo(() => types.find((t) => t.id === typeId), [types, typeId]);
  /** 模板硬门禁：所选类型的 hint Skill 评测未全部通过 → 不能进入下一步 / 创建 */
  const gate = detail?.gate ?? selected?.gate;
  const gateBlocked = !!gate && !gate.ok;
  const gateBanner = gateBlocked ? (
    <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      <div className="font-semibold">该项目类型暂不能启动：Skill 评测门禁未通过，请先修复并通过评测</div>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {(gate?.reasons ?? []).map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
    </div>
  ) : null;

  async function submit() {
    setError('');
    if (!name.trim()) {
      setError('请填写项目名称');
      setStep(2);
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          typeId,
          name: name.trim(),
          clientProfile: Object.fromEntries(Object.entries(profile).filter(([, v]) => v.trim())),
          enterpriseId: enterpriseId || undefined,
          stagePlan: (detail?.stages ?? []).map((s) => ({ stageKey: s.stageKey, skipped: !s.required && !!skipped[s.stageKey] })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? '创建失败');
      router.push(`/projects/${data.project.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建失败');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="新建咨询项目"
        subtitle="沿咨询旅程轴选择项目类型（评估诊断 → 规划设计 → 实施落地 → 持续运营，培训赋能为贯穿服务）→ 填写客户画像 → 确认阶段计划（可裁剪可选阶段）"
      />

      <ol className="mt-4 flex items-center gap-2 text-xs">
        {[1, 2, 3].map((n) => (
          <li key={n} className="flex items-center gap-2">
            <span className={`flex h-5 w-5 items-center justify-center rounded-full ${step >= n ? 'bg-blue-700 text-white' : 'bg-slate-200 text-slate-500'}`}>{n}</span>
            <span className={step >= n ? 'text-slate-800' : 'text-slate-400'}>{['选择类型', '客户画像', '阶段计划'][n - 1]}</span>
            {n < 3 ? <span className="mx-2 h-px w-8 bg-slate-300" /> : null}
          </li>
        ))}
      </ol>

      {selected ? (
        <div className="mt-3 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-slate-700 xl:hidden">
          <span className="font-semibold text-blue-700">已选：</span>
          {selected.name}（{selected.domain.name} · {engagementLabel(selected.engagementModel)} · {selected.stagesCount} 个阶段）
        </div>
      ) : null}

      <div className="mt-4 flex gap-6">
        <div className="min-w-0 flex-1">
          {step === 1 ? (
            <div>
              <div className="mb-3 flex items-center justify-end text-xs">
                <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
                  {([['journey', '旅程视图'], ['matrix', '矩阵视图']] as const).map(([k, label]) => (
                    <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={`rounded px-2.5 py-1 ${view === k ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {view === 'journey' ? (
                <div className="card p-4">
                  <ProjectJourney mode="select" types={types} projects={projects} selectedId={typeId} onSelect={setTypeId} onConfirm={(id) => { setTypeId(id); if (types.find((t) => t.id === id)?.gate.ok !== false) setStep(2); }} />
                </div>
              ) : (
              <div className="overflow-x-auto">
              <div className="grid min-w-[760px] gap-2" style={{ gridTemplateColumns: `150px repeat(${matrix.models.length}, minmax(180px, 1fr))` }}>
                <div className="self-end px-2 pb-1 text-xs text-slate-400">主题 ＼ 形态</div>
                {matrix.models.map((m) => {
                  const meta = ENGAGEMENT_MODELS.find((x) => x.key === m);
                  return (
                    <div key={m} className="px-2 pb-1">
                      <div className="text-sm font-semibold text-slate-800">{meta?.label ?? m}</div>
                      <div className="text-[11px] text-slate-500">{meta?.hint}</div>
                    </div>
                  );
                })}
                {matrix.domains.map((d) => (
                  <Fragment key={d.id}>
                    <div className="rounded-md bg-slate-100 px-3 py-2">
                      <div className="text-sm font-medium text-slate-800">{d.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {d.count} 个类型{d.inbound ? ` · 被 ${d.inbound} 个类型联动` : ''}
                      </div>
                    </div>
                    {matrix.models.map((m) => {
                      const t = types.find((x) => x.domain.id === d.id && x.engagementModel === m);
                      if (!t) return <div key={`${d.id}-${m}`} className="rounded-md border border-dashed border-slate-200" />;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setTypeId(t.id)}
                          className={`card flex flex-col p-3 text-left transition ${typeId === t.id ? 'ring-2 ring-blue-600' : 'hover:border-blue-300'}`}
                        >
                          <div className="text-sm font-semibold text-slate-900">
                            {t.name}
                            {!t.gate.ok ? (
                              <span className="badge ml-2 bg-amber-50 text-amber-700" title={t.gate.reasons.join('\n')}>
                                Skill 评测门禁未通过
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500">{t.stagesCount} 个阶段</div>
                          {t.secondaryDomains.length ? <div className="mt-2 text-[11px] text-slate-500">联动：{t.secondaryDomains.map((s) => s.name).join('、')}</div> : null}
                          {t.typicalScope ? <div className="mt-2 line-clamp-3 text-xs text-slate-600">{t.typicalScope}</div> : null}
                        </button>
                      );
                    })}
                  </Fragment>
                ))}
                {crossCutting.length ? (
                  <Fragment>
                    <div className="rounded-md bg-slate-100 px-3 py-2">
                      <div className="text-sm font-medium text-slate-800">贯穿服务</div>
                      <div className="text-[11px] text-slate-500">适用于旅程任意阶段</div>
                    </div>
                    {matrix.models.map((m, i) => {
                      const t = crossCutting[i];
                      if (!t) return <div key={`cc-${m}`} className="rounded-md border border-dashed border-slate-200" />;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setTypeId(t.id)}
                          className={`card flex flex-col p-3 text-left transition ${typeId === t.id ? 'ring-2 ring-blue-600' : 'hover:border-blue-300'}`}
                        >
                          <div className="text-sm font-semibold text-slate-900">
                            {t.name}
                            {!t.gate.ok ? (
                              <span className="badge ml-2 bg-amber-50 text-amber-700" title={t.gate.reasons.join('\n')}>
                                Skill 评测门禁未通过
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500">{engagementLabel(t.engagementModel)}</div>
                          {t.typicalScope ? <div className="mt-2 line-clamp-3 text-xs text-slate-600">{t.typicalScope}</div> : null}
                        </button>
                      );
                    })}
                  </Fragment>
                ) : null}
              </div>
              </div>
              )}
              {gateBanner}
            </div>
          ) : null}

          {step === 2 && selected ? (
            <div className="card space-y-4 p-5">
              <div>
                <label className="label">项目名称</label>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={`${selected.name} - 客户名称`} />
              </div>
              {enterprises.length ? (
                <div>
                  <label className="label">关联企业转型图（可选）</label>
                  <select className="select" value={enterpriseId} onChange={(e) => linkEnterprise(e.target.value)}>
                    <option value="">不关联</option>
                    {enterprises.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name} · {e.industry}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] text-slate-500">关联后，对话会注入该企业的转型图（评估优先级、能力缺口、数智化成熟度、举措 ROI），评估结论按数智化成熟度模型的七个维度提取。</p>
                </div>
              ) : null}
              <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {PROFILE_FIELDS.map((f) => (
                  <div key={f.key} className={f.textarea ? 'md:col-span-2 2xl:col-span-3' : ''}>
                    <label className="label">{f.label}</label>
                    {f.textarea ? (
                      <textarea className="input min-h-16" value={profile[f.key] ?? ''} onChange={(e) => setProfile({ ...profile, [f.key]: e.target.value })} placeholder={f.placeholder} />
                    ) : (
                      <input className="input" value={profile[f.key] ?? ''} onChange={(e) => setProfile({ ...profile, [f.key]: e.target.value })} placeholder={f.placeholder} />
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {step === 3 && detail ? (
            <div>
              {gateBanner}
              <div className="grid gap-3 xl:grid-cols-2">
                {detail.stages.map((s) => (
                  <div key={s.stageKey} className={`card p-4 ${!s.required && skipped[s.stageKey] ? 'opacity-60' : ''}`}>
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-sm font-medium">
                          {s.position + 1}. {s.name}
                          {s.required ? <span className="badge ml-2 bg-slate-100 text-slate-600">必选</span> : null}
                        </div>
                        <div className="mt-1 text-xs text-slate-600">活动：{s.activities.map((a) => a.name).join('、') || '—'}</div>
                        <div className="text-xs text-slate-600">交付物：{s.expectedDeliverables.join('、') || '—'}</div>
                        <div className="text-xs text-slate-500">门禁：{s.gates.map((g) => g.rule).join('；') || '—'}</div>
                      </div>
                      {!s.required ? (
                        <label className="flex shrink-0 items-center gap-1 text-xs text-slate-600">
                          <input type="checkbox" checked={!!skipped[s.stageKey]} onChange={(e) => setSkipped({ ...skipped, [s.stageKey]: e.target.checked })} />
                          跳过
                        </label>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs text-slate-500">阶段计划在创建后仍可在工作台中裁剪（必选阶段除外）。</p>
            </div>
          ) : null}

          {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}

          <div className="mt-6 flex items-center justify-between">
            <button type="button" className="btn btn-ghost" onClick={() => setStep(Math.max(1, step - 1))} disabled={step === 1}>
              上一步
            </button>
            {step < 3 ? (
              <button type="button" className="btn btn-primary" onClick={() => setStep(step + 1)} disabled={(step === 1 && !typeId) || gateBlocked}>
                下一步
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={submit} disabled={submitting || gateBlocked} title={gateBlocked ? 'Skill 评测门禁未通过，暂不能创建' : undefined}>
                {submitting ? '创建中…' : '创建项目'}
              </button>
            )}
          </div>
        </div>

        <aside className="hidden xl:block xl:w-80 xl:shrink-0">
          <div className="card sticky top-6 space-y-3 p-4">
            <div className="text-sm font-semibold text-slate-900">已选类型</div>
            {selected ? (
              <>
                <div className="text-base font-semibold text-blue-700">{selected.name}</div>
                <dl className="space-y-2 text-xs">
                  <div className="flex gap-2">
                    <dt className="w-12 shrink-0 text-slate-500">主题</dt>
                    <dd className="text-slate-800">{selected.domain.name}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="w-12 shrink-0 text-slate-500">形态</dt>
                    <dd className="text-slate-800">{engagementLabel(selected.engagementModel)}</dd>
                  </div>
                  {selected.secondaryDomains.length ? (
                    <div className="flex gap-2">
                      <dt className="w-12 shrink-0 text-slate-500">联动</dt>
                      <dd className="text-slate-800">{selected.secondaryDomains.map((s) => s.name).join('、')}</dd>
                    </div>
                  ) : null}
                  <div className="flex gap-2">
                    <dt className="w-12 shrink-0 text-slate-500">生命周期</dt>
                    <dd className="text-slate-800">
                      v{selected.lifecycle.version} · {selected.stagesCount} 个阶段
                    </dd>
                  </div>
                </dl>
                {selected.typicalScope ? <p className="text-xs leading-relaxed text-slate-600">{selected.typicalScope}</p> : null}
              </>
            ) : (
              <p className="text-xs leading-relaxed text-slate-500">在左侧矩阵中选择一个项目类型。同一行共享咨询主题，同一列共享交付逻辑；「联动」表示该类型通常会与对应主题的项目配套开展。</p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

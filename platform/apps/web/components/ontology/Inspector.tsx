'use client';

// 右侧检查器：查看 / 编辑节点（基本信息、属性、成熟度、ROI、参考资料、附件、关系），或在指定层新建节点；行业参考模板节点只读
import { useRef, useState } from 'react';
import { BENEFIT_NAMES, TYPE_STYLE, api, type Benefit, type Maturity, type Node, type Payload, type PropertyDef, type Roi } from './types';
import { enumLabel } from './modelText';

interface Props {
  payload: Payload;
  /** 查看或编辑的节点 id */
  selectedId: string | null;
  /** 新建模式：限定某一层（null 表示全部类型） */
  creating: { layer: string | null } | null;
  onClose: () => void;
  /** 保存成功后回调（新建时带新节点 id；notice 为创建成功但后续步骤失败时的提示） */
  onSaved: (id?: string, notice?: string) => void;
}

type Attachment = NonNullable<Node['attachments']>[number];

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const LEVELS = [1, 2, 3, 4, 5];
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
/** 多行文本 ↔ 列表：每行一条 */
const splitList = (s: string) => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const toAttrsText = (attrs?: Record<string, unknown>) => Object.fromEntries(Object.entries(attrs ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v.join('\n') : String(v ?? '')]));
const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const emptyBenefit = (): Benefit => ({ category: 'efficiency', description: '', annual: 0, attribution: 1 });
const DEFAULT_ROI: Roi = { investment: 0, annualCost: 0, horizonYears: 3, discountRate: 0.1, benefits: [emptyBenefit()] };

/** 分节标题 */
function Section({ title, extra, children }: { title: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between border-b border-slate-100 pb-1">
        <span className="text-xs font-semibold text-slate-700">{title}</span>
        {extra}
      </div>
      {children}
    </section>
  );
}

/** 属性行：中文标签 + 按数据类型选择的控件 + 说明 */
function PropRow({ p, control }: { p: PropertyDef; control: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[112px_1fr] items-start gap-2">
      <label className="label pt-1.5">
        {p.label}
        {p.required ? <span className="text-rose-500">*</span> : null}
      </label>
      <div>
        {control}
        {p.description ? <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{p.description}</p> : null}
      </div>
    </div>
  );
}

export function Inspector({ payload, selectedId, creating, onClose, onSaved }: Props) {
  const { graph } = payload;
  const node = creating ? undefined : graph.nodes.find((n) => n.id === selectedId);
  if (!creating && !node) return null;
  return <InspectorForm key={creating ? `new-${creating.layer ?? 'all'}` : node!.id} {...{ payload, node, creating, onClose, onSaved }} />;
}

function InspectorForm({ payload, node, creating, onClose, onSaved }: Omit<Props, 'selectedId'> & { node: Node | undefined }) {
  const { schema, graph, enterprise } = payload;
  const readOnly = !!node && node.enterpriseId === null;
  const layerTypes = creating?.layer ? schema.nodeTypes.filter((t) => t.layer === creating.layer) : schema.nodeTypes;

  const [type, setType] = useState(node?.type ?? layerTypes[0]?.key ?? '');
  const [name, setName] = useState(node?.name ?? '');
  const [summary, setSummary] = useState(node?.summary ?? '');
  const [status, setStatus] = useState(node?.status ?? 'hypothesis');
  const [attrs, setAttrs] = useState<Record<string, string>>(toAttrsText(node?.attrs));
  const [maturity, setMaturity] = useState<Maturity | null>(node?.maturity ?? null);
  const [roi, setRoi] = useState<Roi | null>(node?.roi ?? null);
  const [refs, setRefs] = useState(node?.refs?.join('\n') ?? '');
  const [attachments, setAttachments] = useState<Attachment[]>(node?.attachments ?? []);
  // 新建时先选好文件，创建节点成功后再一并上传
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [newRel, setNewRel] = useState({ target: '', rel: '' });
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  const typeDef = schema.nodeTypes.find((t) => t.key === type);
  const typeName = Object.fromEntries(schema.nodeTypes.map((t) => [t.key, t.name]));
  const layerName = Object.fromEntries(schema.layers.map((l) => [l.key, l.name]));
  const relationName = Object.fromEntries(schema.relationTypes.map((r) => [r.key, r.name]));

  // ── 成熟度：只在有适用模型的对象类型上显示；规则要求的类型（业务能力）直接给出默认评估 ──
  const usableModels = schema.maturityModels.filter((m) => !m.appliesTo?.length || m.appliesTo.includes(type));
  const maturityRequired = schema.rules.some((r) => r.enabled && r.scope === type && /-maturity$/.test(r.id));
  const defaultMaturity = (): Maturity | null => {
    // 数据管理能力默认按 DCMM 辅助模型的能力域评估，其余能力默认用主模型（数智化成熟度模型，带维度）；都没有再退到不分维度的通用模型
    const primary = usableModels.find((m) => m.dimensions?.length);
    const pick = (type === 'capability' && attrs.l1 === '数据管理能力' ? usableModels.find((m) => m.key === 'dcmm') ?? primary : primary) ?? usableModels.find((m) => !m.dimensions?.length) ?? usableModels[0];
    return pick ? { model: pick.key, ...(pick.dimensions?.length ? { dimension: '' } : {}), current: 1 } : null;
  };
  const shownMaturity = maturity ?? (maturityRequired ? defaultMaturity() : null);
  const model = usableModels.find((m) => m.key === shownMaturity?.model);
  const levelName = (lv: number) => model?.levels.find((l) => l.level === lv)?.name ?? `L${lv}`;

  // ── ROI：举措必填，直接给出默认模型 ──
  const roiRequired = type === 'initiative';
  const shownRoi = roi ?? (roiRequired ? DEFAULT_ROI : null);

  const setAttr = (p: PropertyDef, value: string) => setAttrs((a) => ({ ...a, [p.name]: value }));

  /** 表单文本 → 属性值（按数据类型转换；空值不提交） */
  const attrsOut = () => {
    const out: Record<string, unknown> = { ...(node?.attrs ?? {}) };
    for (const p of typeDef?.properties ?? []) {
      const raw = (attrs[p.name] ?? '').trim();
      if (!raw) {
        delete out[p.name];
        continue;
      }
      out[p.name] = p.multiple ? splitList(raw) : p.datatype === 'number' ? Number(raw) : p.datatype === 'boolean' ? raw === 'true' : raw;
    }
    return out;
  };

  /** 保存前的必填检查，给出中文提示 */
  const formProblems = (): string[] => {
    const problems: string[] = [];
    if (!name.trim()) problems.push('请填写名称');
    for (const p of typeDef?.properties ?? []) {
      const raw = (attrs[p.name] ?? '').trim();
      if (p.required && !raw) problems.push(`请填写${p.label}`);
      if (raw && p.datatype === 'number' && !Number.isFinite(Number(raw))) problems.push(`${p.label}须为数字`);
    }
    if (shownMaturity && model?.dimensions?.length && !shownMaturity.dimension) problems.push('请选择成熟度评估的能力域');
    if (shownRoi) {
      if (!(shownRoi.investment > 0)) problems.push('ROI：一次性投入须大于 0');
      if (shownRoi.benefits.some((b) => !b.description.trim() || !(b.annual > 0))) problems.push('ROI：每项收益须填写描述且年收益大于 0');
    }
    return problems;
  };

  const save = async () => {
    const problems = formProblems();
    if (problems.length) {
      setError(problems.join('；'));
      return;
    }
    setBusy(true);
    setError('');
    setSaved(false);
    const summaryText = summary.trim();
    const body = { name: name.trim(), status, attrs: attrsOut(), maturity: shownMaturity, roi: shownRoi, refs: splitList(refs) };
    try {
      if (creating) {
        const res = await api<{ node: { id: string } }>(`/api/ontology/enterprises/${enterprise.id}/nodes`, {
          method: 'POST',
          headers: JSON_HEADERS,
          body: JSON.stringify({ ...body, type, summary: summaryText || undefined, maturity: shownMaturity ?? undefined, roi: shownRoi ?? undefined }),
        });
        let notice: string | undefined;
        if (pendingFiles.length) {
          try {
            await uploadFiles(res.node.id, pendingFiles);
          } catch (e) {
            notice = `节点已创建，但附件上传失败：${(e as Error).message}`;
          }
        }
        onSaved(res.node.id, notice);
      } else {
        await api(`/api/ontology/nodes/${node!.id}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ ...body, summary: summaryText }) });
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
        onSaved();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** 删除节点：关系与附件一并删除；同步节点 / 被项目绑定的节点由接口拒绝（409） */
  const removeNode = async () => {
    if (!node || !window.confirm(`删除节点「${node.name}」？其关系与附件将一并删除，不可恢复。`)) return;
    setBusy(true);
    setError('');
    try {
      await api(`/api/ontology/nodes/${node.id}`, { method: 'DELETE' });
      onSaved(undefined, '节点已删除');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // ── 附件：节点创建后可上传（文件存服务端，节点只记录清单）──────────────────
  const uploadFiles = async (nodeId: string, files: File[]) => {
    const form = new FormData();
    for (const f of files) form.append('files', f);
    const d = await api<{ attachments: Attachment[] }>(`/api/ontology/nodes/${nodeId}/attachments`, { method: 'POST', body: form });
    setAttachments(d.attachments);
    return d.attachments;
  };
  const upload = async (files: FileList | null) => {
    if (!files?.length || !node) return;
    setUploading(true);
    setError('');
    try {
      await uploadFiles(node.id, [...files]);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  /** 新建模式：先暂存待上传文件（超过 20MB 的直接忽略并提示） */
  const pickFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const tooBig = [...files].filter((f) => f.size > MAX_ATTACHMENT_BYTES);
    const ok = [...files].filter((f) => f.size <= MAX_ATTACHMENT_BYTES);
    setPendingFiles((list) => [...list, ...ok.filter((f) => !list.some((x) => x.name === f.name && x.size === f.size))]);
    setError(tooBig.length ? `已忽略超过 20MB 的文件：${tooBig.map((f) => f.name).join('、')}` : '');
    if (fileRef.current) fileRef.current.value = '';
  };
  const removeAttachment = async (attachmentId: string) => {
    if (!node) return;
    setBusy(true);
    setError('');
    try {
      const d = await api<{ attachments: Attachment[] }>(`/api/ontology/nodes/${node.id}/attachments/${attachmentId}`, { method: 'DELETE' });
      setAttachments(d.attachments);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // ── 关系 ──────────────────────────────────────────────────────────────────
  const edges = node ? graph.edges.filter((e) => e.fromId === node.id || e.toId === node.id) : [];
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const target = nodeById.get(newRel.target);
  /** 模式允许的关系选项：方向|类型 */
  const relOptions = node && target
    ? schema.relationTypes.flatMap((r) => [
        ...(r.from.includes(node.type) && r.to.includes(target.type) ? [`out|${r.key}`] : []),
        ...(r.from.includes(target.type) && r.to.includes(node.type) ? [`in|${r.key}`] : []),
      ])
    : [];
  const addRelation = async () => {
    if (!node || !target) return;
    const [dir, relType] = newRel.rel.split('|');
    setBusy(true);
    setError('');
    try {
      await api('/api/ontology/edges', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(dir === 'out' ? { fromId: node.id, toId: target.id, type: relType } : { fromId: target.id, toId: node.id, type: relType }),
      });
      setNewRel({ target: '', rel: '' });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const removeRelation = async (fromId: string, toId: string, relType: string) => {
    setBusy(true);
    setError('');
    try {
      await api(`/api/ontology/edges?fromId=${encodeURIComponent(fromId)}&toId=${encodeURIComponent(toId)}&type=${encodeURIComponent(relType)}`, { method: 'DELETE' });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // ── ROI 编辑 ─────────────────────────────────────────────────────────────
  const setRoiField = (patch: Partial<Roi>) => setRoi((r) => ({ ...(r ?? shownRoi ?? DEFAULT_ROI), ...patch }));
  const setBenefit = (i: number, patch: Partial<Benefit>) => setRoi((r) => ({ ...(r ?? shownRoi ?? DEFAULT_ROI), benefits: (r ?? shownRoi ?? DEFAULT_ROI).benefits.map((b, j) => (j === i ? { ...b, ...patch } : b)) }));

  /** 按数据类型选择控件：枚举 / 是否 / 引用用下拉，日期用日期控件，数值用数字输入，多值用多行文本 */
  const propControl = (p: PropertyDef) => {
    const v = attrs[p.name] ?? '';
    if (p.datatype === 'enum') {
      return (
        <select className="select" value={v} onChange={(e) => setAttr(p, e.target.value)}>
          <option value="">{p.required ? '请选择' : '未填写'}</option>
          {(p.enum ?? []).map((x) => (
            <option key={x} value={x}>
              {enumLabel(p, x)}
            </option>
          ))}
        </select>
      );
    }
    if (p.datatype === 'boolean') {
      return (
        <select className="select" value={v} onChange={(e) => setAttr(p, e.target.value)}>
          <option value="">未填写</option>
          <option value="true">是</option>
          <option value="false">否</option>
        </select>
      );
    }
    if (p.datatype === 'ref') {
      const options = graph.nodes.filter((n) => n.type === p.refType && n.id !== node?.id);
      return (
        <select className="select" value={v} onChange={(e) => setAttr(p, e.target.value)}>
          <option value="">{p.required ? '请选择' : '未填写'}</option>
          {v && !options.some((n) => n.id === v) ? <option value={v}>{v}</option> : null}
          {options.map((n) => (
            <option key={n.id} value={n.id}>
              {n.name}
            </option>
          ))}
        </select>
      );
    }
    if (p.datatype === 'date') return <input type="date" className="input" value={v} onChange={(e) => setAttr(p, e.target.value)} />;
    if (p.datatype === 'number') return <input type="number" step="any" className="input" value={v} onChange={(e) => setAttr(p, e.target.value)} />;
    if (p.multiple) return <textarea className="input min-h-[60px]" value={v} onChange={(e) => setAttr(p, e.target.value)} placeholder="每行一条" />;
    return <input className="input" value={v} onChange={(e) => setAttr(p, e.target.value)} />;
  };

  return (
    <aside className="fixed right-4 top-16 z-20 max-h-[calc(100vh-5rem)] w-[440px] overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
      <div className="sticky top-0 z-10 flex items-start justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
        <div className="min-w-0">
          <div className="text-[11px] text-slate-500">{creating ? `新增节点${creating.layer ? ` · ${layerName[creating.layer] ?? ''}` : ''}` : readOnly ? '行业参考模板节点（只读）' : '编辑节点'}</div>
          <div className="flex flex-wrap items-center gap-1.5">
            {node ? <span className={`badge ${TYPE_STYLE[node.type] ?? 'bg-slate-100 text-slate-600'}`}>{typeName[node.type] ?? node.type}</span> : null}
            {node ? <span className="truncate font-medium text-slate-900">{node.name}</span> : <span className="text-slate-400">填写信息后创建节点</span>}
          </div>
          {node ? <div className="mt-0.5 font-mono text-[11px] text-slate-400">{node.id}</div> : null}
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="关闭">
          关闭
        </button>
      </div>

      <fieldset disabled={readOnly || busy} className="space-y-4 px-4 py-3">
        {typeDef?.description ? <p className="rounded-md bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">{typeDef.description}</p> : null}

        <Section title="基本信息">
          <div className="grid grid-cols-[112px_1fr] items-center gap-2">
            <label className="label">类型</label>
            {creating ? (
              <select className="select" value={type} onChange={(e) => { setType(e.target.value); setAttrs({}); setMaturity(null); }}>
                {schema.layers.map((l) => {
                  const ts = layerTypes.filter((t) => t.layer === l.key);
                  return ts.length ? (
                    <optgroup key={l.key} label={l.name}>
                      {ts.map((t) => (
                        <option key={t.key} value={t.key}>
                          {t.name}
                        </option>
                      ))}
                    </optgroup>
                  ) : null;
                })}
              </select>
            ) : (
              <span className="text-sm text-slate-700">{typeDef?.name ?? type}</span>
            )}
          </div>
          <div className="grid grid-cols-[112px_1fr] items-center gap-2">
            <label className="label">
              名称<span className="text-rose-500">*</span>
            </label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </div>
          <div className="grid grid-cols-[112px_1fr] items-start gap-2">
            <label className="label pt-1.5">摘要</label>
            <textarea className="input min-h-[60px]" value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={2000} placeholder="一句话说明这个节点是什么、为什么存在" />
          </div>
          <div className="grid grid-cols-[112px_1fr] items-center gap-2">
            <label className="label">状态</label>
            <span className="segmented">
              <button type="button" aria-pressed={status === 'hypothesis'} onClick={() => setStatus('hypothesis')}>
                假设
              </button>
              <button type="button" aria-pressed={status === 'confirmed'} onClick={() => setStatus('confirmed')}>
                已确认
              </button>
            </span>
          </div>
        </Section>

        {(typeDef?.properties.length ?? 0) > 0 ? (
          <Section title="属性">
            {typeDef!.properties.map((p) => (
              <PropRow key={p.name} p={p} control={propControl(p)} />
            ))}
          </Section>
        ) : null}

        {usableModels.length ? (
          <Section
            title="成熟度评估"
            extra={maturityRequired ? <span className="text-[11px] text-slate-400">此类节点必填</span> : shownMaturity ? <button type="button" className="text-xs text-slate-500 hover:underline" onClick={() => setMaturity(null)}>移除</button> : null}
          >
            {shownMaturity ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="label">评估模型</span>
                    <select className="select" value={shownMaturity.model} onChange={(e) => { const m = usableModels.find((x) => x.key === e.target.value); setMaturity({ model: e.target.value, ...(m?.dimensions?.length ? { dimension: '' } : {}), current: shownMaturity.current }); }}>
                      {usableModels.map((m) => (
                        <option key={m.key} value={m.key}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {model?.dimensions?.length ? (
                    <label className="block">
                      <span className="label">
                        能力域<span className="text-rose-500">*</span>
                      </span>
                      <select className="select" value={shownMaturity.dimension ?? ''} onChange={(e) => setMaturity({ ...shownMaturity, dimension: e.target.value })}>
                        <option value="">请选择</option>
                        {model.dimensions.map((d) => (
                          <option key={d.key} value={d.key}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="label">现状等级</span>
                    <select className="select" value={shownMaturity.current} onChange={(e) => setMaturity({ ...shownMaturity, current: Number(e.target.value) })}>
                      {LEVELS.map((lv) => (
                        <option key={lv} value={lv}>
                          {lv} {levelName(lv)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="label">目标等级</span>
                    <select className="select" value={shownMaturity.target ?? ''} onChange={(e) => setMaturity({ ...shownMaturity, target: e.target.value ? Number(e.target.value) : undefined })}>
                      <option value="">暂未设定</option>
                      {LEVELS.map((lv) => (
                        <option key={lv} value={lv}>
                          {lv} {levelName(lv)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {model?.description ? <p className="text-[11px] leading-snug text-slate-500">{model.description}</p> : null}
                <label className="block">
                  <span className="label">评估依据</span>
                  <input className="input" value={shownMaturity.evidence ?? ''} onChange={(e) => setMaturity({ ...shownMaturity, evidence: e.target.value })} placeholder="访谈记录、指标数据、文档等" />
                </label>
                <label className="block">
                  <span className="label">备注</span>
                  <input className="input" value={shownMaturity.note ?? ''} onChange={(e) => setMaturity({ ...shownMaturity, note: e.target.value })} />
                </label>
              </div>
            ) : (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMaturity(defaultMaturity())}>
                + 添加成熟度评估
              </button>
            )}
          </Section>
        ) : null}

        {roiRequired ? (
          <Section title="ROI 模型" extra={<span className="text-[11px] text-slate-400">举措必填 · 单位：万元</span>}>
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="label">一次性投入</span>
                  <input type="number" className="input" min={0} step="any" value={shownRoi!.investment} onChange={(e) => setRoiField({ investment: Number(e.target.value) })} />
                </label>
                <label className="block">
                  <span className="label">年运营成本</span>
                  <input type="number" className="input" min={0} step="any" value={shownRoi!.annualCost} onChange={(e) => setRoiField({ annualCost: Number(e.target.value) })} />
                </label>
                <label className="block">
                  <span className="label">年限（年）</span>
                  <input type="number" className="input" min={1} max={30} value={shownRoi!.horizonYears} onChange={(e) => setRoiField({ horizonYears: Number(e.target.value) })} />
                </label>
                <label className="block">
                  <span className="label">折现率 %</span>
                  <input type="number" className="input" min={0} max={100} step="0.5" value={Math.round((shownRoi!.discountRate ?? 0.1) * 1000) / 10} onChange={(e) => setRoiField({ discountRate: Number(e.target.value) / 100 })} />
                </label>
              </div>
              <div className="text-[11px] font-semibold text-slate-500">收益项（年化）</div>
              {shownRoi!.benefits.map((b, i) => (
                <div key={i} className="grid grid-cols-[88px_1fr] items-center gap-1.5 rounded border border-slate-100 bg-slate-50/60 p-1.5">
                  <select className="select" value={b.category} onChange={(e) => setBenefit(i, { category: e.target.value })}>
                    {Object.entries(BENEFIT_NAMES).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <input className="input" value={b.description} onChange={(e) => setBenefit(i, { description: e.target.value })} placeholder="收益描述" maxLength={200} />
                  <label className="col-span-2 flex items-center gap-1 text-[11px] text-slate-500">
                    年收益
                    <input type="number" className="input" min={0} step="any" value={b.annual} onChange={(e) => setBenefit(i, { annual: Number(e.target.value) })} />
                    归因
                    <input type="number" className="input" min={0} max={1} step="0.1" value={b.attribution} onChange={(e) => setBenefit(i, { attribution: Number(e.target.value) })} />
                    概率
                    <input type="number" className="input" min={0} max={1} step="0.1" value={b.probability ?? ''} placeholder="1" onChange={(e) => setBenefit(i, { probability: e.target.value ? Number(e.target.value) : undefined })} />
                    {shownRoi!.benefits.length > 1 ? (
                      <button type="button" className="ml-auto text-rose-600 hover:underline" onClick={() => setRoi((r) => ({ ...(r ?? shownRoi!), benefits: (r ?? shownRoi!).benefits.filter((_, j) => j !== i) }))}>
                        删除
                      </button>
                    ) : null}
                  </label>
                </div>
              ))}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRoi((r) => ({ ...(r ?? shownRoi!), benefits: [...(r ?? shownRoi!).benefits, emptyBenefit()] }))}>
                + 收益项
              </button>
            </div>
          </Section>
        ) : null}

        <Section title="参考资料">
          <textarea className="input min-h-[60px]" value={refs} onChange={(e) => setRefs(e.target.value)} placeholder="文档名、报告编号或链接（https://…），每行一条" />
        </Section>

        <Section title="附件" extra={<span className="text-[11px] text-slate-400">{creating ? '随节点一并上传 · 单个不超过 20MB' : '单个文件不超过 20MB'}</span>}>
          {creating
            ? pendingFiles.length
              ? pendingFiles.map((f, i) => (
                  <div key={`${f.name}-${f.size}`} className="flex items-center gap-1.5 rounded border border-slate-100 bg-slate-50/60 px-2 py-1 text-xs">
                    <span className="truncate text-slate-700">{f.name}</span>
                    <span className="shrink-0 text-slate-400">{fmtSize(f.size)}</span>
                    <button type="button" className="ml-auto shrink-0 text-slate-400 hover:text-rose-600" onClick={() => setPendingFiles((list) => list.filter((_, j) => j !== i))} aria-label={`移除 ${f.name}`}>
                      ×
                    </button>
                  </div>
                ))
              : null
            : attachments.length
              ? attachments.map((a) => (
                  <div key={a.id} className="flex items-center gap-1.5 rounded border border-slate-100 bg-slate-50/60 px-2 py-1 text-xs">
                    <a className="truncate text-slate-700 hover:underline" href={`/api/ontology/nodes/${node!.id}/attachments/${a.id}`} target="_blank" rel="noreferrer" title={a.name}>
                      {a.name}
                    </a>
                    <span className="shrink-0 text-slate-400">{fmtSize(a.size)}</span>
                    {!readOnly ? (
                      <button type="button" className="ml-auto shrink-0 text-slate-400 hover:text-rose-600" onClick={() => removeAttachment(a.id)} aria-label={`删除附件 ${a.name}`}>
                        ×
                      </button>
                    ) : null}
                  </div>
                ))
              : null}
          {!creating && !attachments.length ? <p className="text-xs text-slate-400">暂无附件，可直接上传相关文件</p> : null}
          {!readOnly ? (
            <label className="btn btn-ghost btn-sm w-fit cursor-pointer">
              <input ref={fileRef} type="file" className="hidden" multiple onChange={(e) => (creating ? pickFiles(e.target.files) : upload(e.target.files))} disabled={uploading} />
              {uploading ? '上传中…' : creating ? '+ 选择文件' : '+ 上传文件'}
            </label>
          ) : null}
        </Section>

        {error ? <p className="rounded-md bg-rose-50 px-2 py-1.5 text-xs text-rose-700">{error}</p> : null}
        {!readOnly ? (
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={busy || !name.trim()}>
              {creating ? '创建节点' : '保存'}
            </button>
            {saved ? (
              <span role="status" className="text-xs text-emerald-700">
                已保存
              </span>
            ) : null}
            {creating ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
                取消
              </button>
            ) : (
              <button type="button" className="btn btn-ghost btn-sm ml-auto text-rose-600" onClick={removeNode} title="关系与附件将一并删除，不可恢复">
                删除节点
              </button>
            )}
          </div>
        ) : null}

        {node ? (
          <Section title="关系" extra={<span className="text-[11px] text-slate-400">删除后立即生效</span>}>
            {edges.length ? (
              <ul className="space-y-1">
                {edges.map((e, i) => {
                  const outgoing = e.fromId === node.id;
                  const other = nodeById.get(outgoing ? e.toId : e.fromId);
                  if (!other) return null;
                  return (
                    <li key={i} className="flex items-center gap-1.5 rounded border border-slate-100 bg-slate-50/60 px-2 py-1 text-xs">
                      <span className="truncate text-slate-700">{outgoing ? '→' : '←'}</span>
                      <span className="shrink-0 text-slate-500">{relationName[e.type] ?? e.type}</span>
                      <span className={`badge shrink-0 ${TYPE_STYLE[other.type] ?? 'bg-slate-100 text-slate-600'}`}>{typeName[other.type] ?? other.type}</span>
                      <span className="truncate text-slate-700">{other.name}</span>
                      <button type="button" className="ml-auto shrink-0 text-slate-400 hover:text-rose-600" onClick={() => removeRelation(e.fromId, e.toId, e.type)} aria-label="删除关系">
                        ×
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-slate-400">暂无关系</p>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <select className="select" value={newRel.target} onChange={(e) => setNewRel((r) => ({ ...r, target: e.target.value, rel: '' }))}>
                <option value="">选择对方节点…</option>
                {schema.nodeTypes.map((t) => {
                  const members = graph.nodes.filter((n) => n.type === t.key && n.id !== node.id);
                  return members.length ? (
                    <optgroup key={t.key} label={t.name}>
                      {members.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.name}
                        </option>
                      ))}
                    </optgroup>
                  ) : null;
                })}
              </select>
              <select className="select" value={newRel.rel} onChange={(e) => setNewRel((r) => ({ ...r, rel: e.target.value }))} disabled={!target}>
                <option value="">{target ? '选择关系…' : '先选对方节点'}</option>
                {relOptions.map((opt) => {
                  const [dir, key] = opt.split('|');
                  return (
                    <option key={opt} value={opt}>
                      {dir === 'out' ? '→' : '←'} {relationName[key] ?? key}
                    </option>
                  );
                })}
              </select>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!newRel.rel || busy} onClick={addRelation}>
              添加关系
            </button>
          </Section>
        ) : null}
      </fieldset>
    </aside>
  );
}

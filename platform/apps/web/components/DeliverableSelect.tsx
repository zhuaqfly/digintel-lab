'use client';
// 交付物节点选择：Artifact 可绑定到本体中的交付物类型（参考本体 + 项目所属企业图），同一份列表也用于展示已绑定的名称
import { useEffect, useState } from 'react';
import { api } from '@/components/ontology/types';

export interface DeliverableOption {
  id: string;
  name: string;
  stage: string;
  stageName: string;
  enterpriseId: string | null;
}

/** 拉取可绑定的交付物节点（enterpriseId 为空时只有参考本体中的） */
export function useDeliverables(enterpriseId: string | null): DeliverableOption[] {
  const [deliverables, setDeliverables] = useState<DeliverableOption[]>([]);
  useEffect(() => {
    let alive = true;
    api<{ deliverables: DeliverableOption[] }>(`/api/ontology/deliverables${enterpriseId ? `?enterpriseId=${encodeURIComponent(enterpriseId)}` : ''}`)
      .then((d) => {
        if (alive) setDeliverables(d.deliverables);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [enterpriseId]);
  return deliverables;
}

export function DeliverableSelect({ deliverables, value, onChange }: { deliverables: DeliverableOption[]; value: string | null; onChange: (id: string | null) => void }) {
  return (
    <select className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} disabled={!deliverables.length}>
      <option value="">{deliverables.length ? '不绑定交付物类型' : '无可用交付物节点'}</option>
      {deliverables.map((d) => (
        <option key={d.id} value={d.id}>
          {d.name}（{d.stageName}）
        </option>
      ))}
    </select>
  );
}

export interface SpecifiableOption {
  id: string;
  name: string;
  type: string;
  typeName: string;
  enterpriseId: string | null;
}

/**
 * 定义对象勾选：这份交付物定义了企业图中的哪些对象（写 交付物 —specifies→ 对象 边）。
 * 候选为 specifies 允许类型的全局 + 企业节点，按类型分组；绑定交付物类型时默认勾选该类型在参考本体中已定义的对象
 */
export function SpecifiesPicker({ enterpriseId, deliverableId, value, onChange }: { enterpriseId: string | null; deliverableId: string | null; value: string[]; onChange: (ids: string[]) => void }) {
  const [candidates, setCandidates] = useState<SpecifiableOption[]>([]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    let alive = true;
    const params = new URLSearchParams();
    if (enterpriseId) params.set('enterpriseId', enterpriseId);
    if (deliverableId) params.set('deliverableId', deliverableId);
    api<{ candidates: SpecifiableOption[]; defaults: string[] }>(`/api/ontology/specifiable?${params}`)
      .then((d) => {
        if (!alive) return;
        setCandidates(d.candidates);
        onChange(d.defaults);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [enterpriseId, deliverableId, onChange]);
  const q = query.trim();
  const shown = candidates.filter((c) => !q || c.name.includes(q) || c.typeName.includes(q));
  const groups: { type: string; typeName: string; items: SpecifiableOption[] }[] = [];
  for (const c of shown) {
    const last = groups[groups.length - 1];
    if (last?.type === c.type) last.items.push(c);
    else groups.push({ type: c.type, typeName: c.typeName, items: [c] });
  }
  function toggle(id: string, checked: boolean) {
    onChange(checked ? [...value, id] : value.filter((v) => v !== id));
  }
  return (
    <div className="basis-full rounded border border-blue-200 bg-white/70 p-2 text-xs">
      <button type="button" className="font-medium text-slate-700" onClick={() => setOpen((o) => !o)}>
        {open ? '收起' : '展开'}定义对象（已选 {value.length}）
      </button>
      {open ? (
        <>
          <input className="input ml-2 w-56" placeholder="筛选对象名称" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="mt-2 max-h-48 space-y-2 overflow-y-auto">
            {groups.map((g) => (
              <div key={g.type}>
                <div className="mb-1 text-[11px] text-slate-400">
                  {g.typeName}（{g.items.length}）
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {g.items.map((it) => (
                    <label key={it.id} className="flex cursor-pointer items-center gap-1 text-slate-700">
                      <input type="checkbox" checked={value.includes(it.id)} onChange={(e) => toggle(it.id, e.target.checked)} />
                      {it.name}
                    </label>
                  ))}
                </div>
              </div>
            ))}
            {!groups.length ? <div className="text-slate-400">{candidates.length ? '没有匹配的对象' : '企业图中暂无可定义的对象'}</div> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

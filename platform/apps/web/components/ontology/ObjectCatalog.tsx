'use client';

import { Fragment, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { NodeTypeDef, OntologySchema } from '@digintel/core';
import { propertyText, relationPairs, typeName } from './modelText';

// 对象目录：按层分组的表格，一行一个对象；点击行展开识别要点、属性与关系
export function ObjectCatalog({ schema }: { schema: OntologySchema }) {
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="card overflow-hidden">
      <div className="overflow-x-auto">
      <table className="table">
        <thead>
          <tr>
            <th>对象</th>
            <th>架构参考</th>
            <th>说明</th>
            <th className="text-right">属性</th>
          </tr>
        </thead>
        <tbody>
          {schema.layers.map((layer) => {
            const types = schema.nodeTypes.filter((t) => t.layer === layer.key);
            return (
              <Fragment key={layer.key}>
                <tr className="bg-slate-50/80">
                  <td colSpan={4} className="text-slate-600">
                    <span className="font-semibold text-slate-800">{layer.name}</span>
                    <code className="ml-2 text-slate-400">{layer.key}</code>
                    <span className="ml-3">{layer.description}</span>
                    <span className="ml-2 text-slate-400">{types.length} 个</span>
                  </td>
                </tr>
                {types.map((t) => (
                  <ObjectRows key={t.key} schema={schema} type={t} open={open === t.key} onToggle={() => setOpen(open === t.key ? null : t.key)} />
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      </div>
    </div>
  );
}

function ObjectRows({ schema, type: t, open, onToggle }: { schema: OntologySchema; type: NodeTypeDef; open: boolean; onToggle: () => void }) {
  const outgoing = schema.relationTypes.filter((r) => relationPairs(r).some((p) => p.from === t.key));
  const incoming = schema.relationTypes.filter((r) => relationPairs(r).some((p) => p.to === t.key));
  return (
    <>
      <tr className="cursor-pointer" onClick={onToggle} aria-expanded={open}>
        <td>
          <span className="inline-flex items-center gap-1 font-medium text-slate-900">
            {open ? <ChevronDown className="h-3.5 w-3.5 text-slate-400" /> : <ChevronRight className="h-3.5 w-3.5 text-slate-400" />}
            {t.name}
          </span>
          <code className="ml-2 text-slate-400">{t.key}</code>
        </td>
        <td className="whitespace-nowrap text-slate-600">{t.archimateRef}</td>
        <td className="text-slate-600">{t.description ?? '—'}</td>
        <td className="whitespace-nowrap text-right tabular-nums text-slate-500">{t.properties.length}</td>
      </tr>
      {open ? (
        <tr className="bg-slate-50/40 hover:bg-slate-50/40">
          <td colSpan={4} className="px-4 py-3">
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="space-y-2">
                {t.identification ? (
                  <p>
                    <span className="font-medium text-slate-800">识别要点：</span>
                    {t.identification}
                  </p>
                ) : null}
                {t.boundary ? (
                  <p>
                    <span className="font-medium text-slate-800">边界：</span>
                    {t.boundary}
                  </p>
                ) : null}
                {t.example ? (
                  <p>
                    <span className="font-medium text-slate-800">示例：</span>
                    {t.example}
                  </p>
                ) : null}
                {t.references?.length ? (
                  <div className="flex flex-wrap gap-1">
                    {t.references.map((r) => (
                      <span key={r} className="badge bg-blue-50 text-blue-700">
                        {r}
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <div className="mb-1 font-medium text-slate-800">作为起点</div>
                    <ul className="space-y-0.5">
                      {outgoing.map((r) => (
                        <li key={r.key}>
                          {r.name} <span className="text-slate-400">→</span> {relationPairs(r).filter((p) => p.from === t.key).map((p) => typeName(schema, p.to)).join('、')}
                        </li>
                      ))}
                      {outgoing.length === 0 ? <li className="text-slate-400">无</li> : null}
                    </ul>
                  </div>
                  <div>
                    <div className="mb-1 font-medium text-slate-800">作为终点</div>
                    <ul className="space-y-0.5">
                      {incoming.map((r) => (
                        <li key={r.key}>
                          {relationPairs(r).filter((p) => p.to === t.key).map((p) => typeName(schema, p.from)).join('、')} <span className="text-slate-400">→</span> {r.name}
                        </li>
                      ))}
                      {incoming.length === 0 ? <li className="text-slate-400">无</li> : null}
                    </ul>
                  </div>
                </div>
              </div>
              <div>
                <div className="mb-1 font-medium text-slate-800">属性（{t.properties.length}）</div>
                <ul className="space-y-0.5">
                  {t.properties.map((p) => (
                    <li key={p.name}>
                      <span className="text-slate-800">
                        {p.label}
                        {p.required ? '*' : ''}
                      </span>
                      <code className="ml-1 text-[11px] text-slate-400">{p.name}</code>
                      <span className="mx-1 text-slate-400">：</span>
                      {p.multiple ? '多值 ' : ''}
                      {propertyText(schema, p)}
                      {p.description ? <span className="text-slate-400">（{p.description}）</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

import Link from 'next/link';
import type { OntologySchema } from '@digintel/core';
import { loadSchema } from '@/lib/ontology';
import { PageHeader, PageTabs } from '@/components/shell/PageHeader';
import { ObjectCatalog } from '@/components/ontology/ObjectCatalog';
import { OntologyModelDiagram } from '@/components/ontology/OntologyModelDiagram';
import { CATEGORY_NAMES, cardinalityText, relationPairs, typeName } from '@/components/ontology/modelText';

// 本体模型：模型图（六层二十四对象与关系，悬停 / 点击看详情）、对象、关系、约束、修订记录五个页签，
// 数量直接标在页签上；层之间的关系写在模型图的泳道里，不再另起说明文字；所有角色可见
const TABS = ['model', 'objects', 'relations', 'constraints', 'revisions'] as const;
type Tab = (typeof TABS)[number];
const STATUS_NAMES: Record<OntologySchema['status'], string> = { draft: '草稿', active: '生效中', deprecated: '已废弃' };

export default async function OntologyModelPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: wanted } = await searchParams;
  const tab = TABS.find((k) => k === wanted) ?? 'model';
  const schema = await loadSchema();
  const hrefOf = (k: Tab) => (k === 'model' ? '/admin/ontology-model' : `/admin/ontology-model?tab=${k}`);

  return (
    <div className="space-y-4">
      <PageHeader
        title="本体模型"
        subtitle={
          <>
            {schema.name}（<code>{schema.ontologyId}</code>）v{schema.version} · {STATUS_NAMES[schema.status]}
          </>
        }
        actions={
          <Link href="/ontology" className="btn btn-ghost btn-sm">
            打开企业图谱 →
          </Link>
        }
        tabs={
          <PageTabs
            items={[
              { key: 'model', label: '本体模型图', href: hrefOf('model'), active: tab === 'model' },
              { key: 'objects', label: '对象', count: schema.nodeTypes.length, href: hrefOf('objects'), active: tab === 'objects' },
              { key: 'relations', label: '关系', count: schema.relationTypes.length, href: hrefOf('relations'), active: tab === 'relations' },
              { key: 'constraints', label: '约束', count: schema.rules.length, href: hrefOf('constraints'), active: tab === 'constraints' },
              { key: 'revisions', label: '修订记录', href: hrefOf('revisions'), active: tab === 'revisions' },
            ]}
          />
        }
      />

      {tab === 'model' ? <OntologyModelDiagram schema={schema} /> : null}
      {tab === 'objects' ? <ObjectCatalog schema={schema} /> : null}

      {tab === 'relations' ? (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>关系</th>
                <th>线型</th>
                <th>读法（起点 → 终点）</th>
                <th>基数</th>
                <th>说明</th>
              </tr>
            </thead>
            <tbody>
              {schema.relationTypes.map((r) => (
                <tr key={r.key}>
                  <td>
                    <div className="font-medium text-slate-900">{r.name}</div>
                    <code className="text-slate-400">{r.key}</code>
                    {r.inverseName ? <div className="text-slate-500">反向：{r.inverseName}</div> : null}
                  </td>
                  <td className="whitespace-nowrap">
                    <span className={`badge ${r.spine ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{r.spine ? '主线' : '支线'}</span>
                  </td>
                  <td>
                    {relationPairs(r).map((p) => (
                      <div key={`${p.from}>${p.to}`}>
                        {typeName(schema, p.from)} → {typeName(schema, p.to)}
                      </div>
                    ))}
                  </td>
                  <td className="whitespace-nowrap text-slate-600">{r.cardinality?.map(cardinalityText).join('；')}</td>
                  <td className="text-slate-600">{r.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      ) : null}

      {tab === 'constraints' ? (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>规则</th>
                <th>类别</th>
                <th>级别</th>
                <th>作用对象</th>
                <th>说明</th>
                <th>判定</th>
              </tr>
            </thead>
            <tbody>
              {schema.rules.map((r) => (
                <tr key={r.id}>
                  <td>
                    <code className="text-slate-800">{r.id}</code>
                    {!r.enabled ? <span className="ml-1 text-slate-400">（停用）</span> : null}
                  </td>
                  <td className="whitespace-nowrap text-slate-600">{CATEGORY_NAMES[r.category] ?? r.category}</td>
                  <td className="whitespace-nowrap">
                    <span className={`badge ${r.severity === 'error' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>{r.severity === 'error' ? '错误' : '提醒'}</span>
                  </td>
                  <td className="whitespace-nowrap text-slate-600">{r.scope ? (schema.relationTypes.find((x) => x.key === r.scope)?.name ?? typeName(schema, r.scope)) : '—'}</td>
                  <td>{r.description}</td>
                  <td className="font-mono text-slate-500">{r.expression ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      ) : null}

      {tab === 'revisions' ? (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>版本</th>
                <th>日期</th>
                <th>说明</th>
              </tr>
            </thead>
            <tbody>
              {(schema.revisions ?? []).map((r) => (
                <tr key={r.version}>
                  <td className="whitespace-nowrap font-medium text-slate-900">{r.version}</td>
                  <td className="whitespace-nowrap text-slate-600">{r.date ?? '—'}</td>
                  <td>{r.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}

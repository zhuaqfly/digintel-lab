// CLI：npm run registry:check —— 校验配置注册表与内容目录的一致性
//      npm run registry:check -- --ontology <dir> —— 校验本体种子（模式 + 参考本体 + 各企业实例）的结构规则与复盘覆盖
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { ConfigLoadError, loadContent, formatIssues, engagementCoverage, indexGraph, mergeGraphs, parseOntologySchema, parseOntologySeed, validateEngagement, validateGraph, type OntologyIssue } from '../index.js';
import { resolveCapabilitiesDir } from '../capabilities-dir.js';

const DEFAULT_ONTOLOGY_DIR = path.resolve('packages/db/seed/ontology');

const formatOntologyIssues = (issues: OntologyIssue[]): string => issues.map((i) => `  - [${i.code}${i.rule ? ` ${i.rule}` : ''}] ${i.nodeId ? `${i.nodeId} ` : ''}${i.edgeId ? `${i.edgeId} ` : ''}${i.message}`).join('\n');

/** 本体种子校验：schema.json → reference.json → 其余每个企业文件（与参考本体合并后校验，复盘覆盖率逐个输出） */
async function checkOntology(dir: string): Promise<void> {
  const read = async (file: string): Promise<unknown> => JSON.parse(await readFile(path.join(dir, file), 'utf8'));
  const schemaResult = parseOntologySchema(await read('schema.json'));
  if (!schemaResult.value || schemaResult.issues.length) {
    console.error(`✗ 本体模式校验失败（${path.join(dir, 'schema.json')}）：\n${formatOntologyIssues(schemaResult.issues)}`);
    process.exit(1);
  }
  const schema = schemaResult.value;
  console.log(`本体目录：${dir}`);
  console.log(`  模式 ${schema.name}（${schema.ontologyId} v${schema.version}）· 分层 ${schema.layers.length} · 节点类型 ${schema.nodeTypes.length} · 关系类型 ${schema.relationTypes.length} · 成熟度模型 ${schema.maturityModels.length}`);

  const seeds = new Map<string, NonNullable<ReturnType<typeof parseOntologySeed>['value']>>();
  let failed = false;
  for (const file of (await readdir(dir)).filter((f) => f.endsWith('.json') && f !== 'schema.json').sort()) {
    const result = parseOntologySeed(await read(file), file === 'reference.json' ? null : file.replace(/\.json$/, ''));
    if (result.issues.length) {
      console.error(`✗ ${file} 解析失败：\n${formatOntologyIssues(result.issues)}`);
      failed = true;
    } else if (result.value) {
      seeds.set(file, result.value);
    }
  }

  const reference = seeds.get('reference.json');
  if (reference) console.log(`  - 参考本体：节点 ${reference.nodes.length} · 边 ${reference.edges.length}`);
  for (const [file, seed] of seeds) {
    if (file === 'reference.json') continue;
    const graph = mergeGraphs(schema, ...(reference ? [reference] : []), seed);
    const issues = validateGraph(graph);
    const idx = indexGraph(graph);
    const coverage = (seed.engagements ?? []).map((e) => `${e.name} ${(engagementCoverage(idx, e).coverage * 100).toFixed(0)}%`);
    console.log(`  - 企业 ${file.replace(/\.json$/, '')}：节点 ${seed.nodes.length} · 边 ${seed.edges.length}（合并后 ${graph.nodes.length} / ${graph.edges.length}）· 复盘覆盖 ${coverage.join('、') || '—'}`);
    if (issues.length) {
      console.error(`    ✗ ${issues.length} 个结构问题：\n${formatOntologyIssues(issues)}`);
      failed = true;
    }
    for (const engagement of seed.engagements ?? []) {
      const engagementIssues = validateEngagement(graph, engagement);
      if (engagementIssues.length) {
        console.error(`    ✗ 复盘「${engagement.name}」问题：\n${formatOntologyIssues(engagementIssues)}`);
        failed = true;
      }
    }
  }
  if (failed) process.exit(1);
  console.log('✓ 本体种子满足模式约束与全部结构规则，复盘路径可达');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const ontologyFlag = args.indexOf('--ontology');
  if (ontologyFlag >= 0) {
    await checkOntology(path.resolve(args[ontologyFlag + 1] && !args[ontologyFlag + 1].startsWith('--') ? args[ontologyFlag + 1] : DEFAULT_ONTOLOGY_DIR));
    return;
  }
  const dir = resolveCapabilitiesDir(args[0]);
  let content;
  try {
    content = await loadContent(dir, { strict: false });
  } catch (e) {
    if (e instanceof ConfigLoadError) {
      console.error(`✗ 配置注册表加载失败（${dir}）：\n${formatIssues(e.issues)}`);
      process.exit(1);
    }
    throw e;
  }
  const { registry, catalog, issues, warnings } = content;
  console.log(`能力目录：${dir}`);
  console.log(
    `  元阶段 ${registry.stageDefinitions.size} · 专业域 ${registry.domains.size} · 生命周期模板 ${registry.lifecycles.size} · 项目类型 ${registry.projectTypes.size}`,
  );
  console.log(`  Skill ${catalog.skills.size} · Agent ${catalog.agents.size}`);
  for (const t of registry.projectTypes.values()) {
    console.log(`  - 项目类型 ${t.id}（${t.name}）→ ${t.lifecycle_template_id.id}@${t.lifecycle_template_id.version}，主域 ${t.domain_id}`);
  }
  for (const w of warnings) console.warn(`  ! ${w}`);
  if (issues.length) {
    console.error(`✗ 发现 ${issues.length} 个一致性问题：\n${formatIssues(issues)}`);
    process.exit(1);
  }
  console.log('✓ 注册表与内容目录一致');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

// 知识索引：项目资料（document）/ 方法论（skill）/ 知识库样例（file）/ 手动条目（manual，可直接粘贴正文或上传文件解析）→ KnowledgeItem + KnowledgeChunk；支持按条目重建
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { prisma, type Document, type KnowledgeItem } from '@digintel/db';
import type { ContentCatalog, Registry, SkillMeta } from '@digintel/core';
import { ApiError, parseWith, readJson } from '../api';
import { chunkText } from './chunk';
import { extractText } from './parse';
import { redactText } from './redact';
import { capabilitiesDir, getRegistry } from '../registry';
import { getSettings } from '../settings';
import { MAX_UPLOAD_BYTES, uploadsRoot } from '../uploads';
import { backfillChunkEmbeddings, embedItemChunks } from './vectors';

export type KnowledgeKind = 'methodology' | 'case' | 'benchmark' | 'industry' | 'document';

const KNOWLEDGE_DIRS: Record<string, KnowledgeKind> = { cases: 'case', benchmarks: 'benchmark', industries: 'industry' };
/** 全局知识条目类型（来源为能力目录 / 知识库文件 / 手动录入，与项目资料相对） */
const GLOBAL_KINDS: KnowledgeKind[] = ['methodology', 'case', 'benchmark', 'industry'];
/** 手动条目可用的类型（项目资料只能来自上传文档） */
export const MANUAL_KINDS = ['methodology', 'case', 'benchmark', 'industry'] as const;
export type ManualKnowledgeKind = (typeof MANUAL_KINDS)[number];
/** 手动条目来源前缀：manual:<uuid>；不来自文件，不参与孤儿清理，只能由管理员编辑 / 删除 */
export const MANUAL_SOURCE_PREFIX = 'manual:';
/** 来源标识：file:knowledge/<dir>/<name> */
const fileSource = (dir: string, name: string) => `file:knowledge/${dir}/${name}`;
/** 索引选项：force = 强制重建分块（单条重建用）；userId = 触发本次索引的用户（有则记录向量化用量） */
export interface IndexOptions {
  force?: boolean;
  userId?: string;
}

export function hashText(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** 解析极简 frontmatter（title: x / tags: [a, b] / tags:\n  - a） */
export function parseSimpleFrontmatter(raw: string): { meta: Record<string, string | string[]>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!m) return { meta: {}, body: raw };
  const meta: Record<string, string | string[]> = {};
  let lastKey = '';
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv) {
      lastKey = kv[1];
      const v = kv[2].trim();
      if (v.startsWith('[') && v.endsWith(']')) meta[lastKey] = v.slice(1, -1).split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
      else if (v) meta[lastKey] = v.replace(/^['"]|['"]$/g, '');
      else meta[lastKey] = [];
      continue;
    }
    const li = /^\s+-\s+(.+)$/.exec(line);
    if (li && lastKey && Array.isArray(meta[lastKey])) (meta[lastKey] as string[]).push(li[1].trim().replace(/^['"]|['"]$/g, ''));
  }
  return { meta, body: m[2] };
}

interface UpsertInput {
  source: string;
  kind: KnowledgeKind;
  title: string;
  content: string;
  projectId?: string | null;
  domainId?: string | null;
  tags?: string[];
}

/** 按 source upsert；内容哈希未变化时跳过重建分块（force = 强制重建分块，单条重建用）；分块重建后已配置 embedding 模型时向量化 */
export async function upsertKnowledgeItem(input: UpsertInput, opts: IndexOptions = {}) {
  const contentHash = hashText(input.content);
  const existing = await prisma.knowledgeItem.findUnique({ where: { source: input.source } });
  if (!opts.force && existing?.contentHash === contentHash) return existing;

  const chunks = chunkText(input.content);
  const item = await prisma.$transaction(async (tx) => {
    const item = await tx.knowledgeItem.upsert({
      where: { source: input.source },
      create: {
        source: input.source,
        kind: input.kind,
        title: input.title,
        content: input.content,
        contentHash,
        projectId: input.projectId ?? null,
        domainId: input.domainId ?? null,
        tags: input.tags ?? [],
      },
      update: {
        kind: input.kind,
        title: input.title,
        content: input.content,
        contentHash,
        projectId: input.projectId ?? null,
        domainId: input.domainId ?? null,
        tags: input.tags ?? [],
      },
    });
    await tx.knowledgeChunk.deleteMany({ where: { itemId: item.id } });
    if (chunks.length) {
      await tx.knowledgeChunk.createMany({ data: chunks.map((text, seq) => ({ itemId: item.id, seq, text })) });
    }
    return item;
  });
  // 向量化在事务外进行（网关调用不占用数据库事务）；失败只告警，稍后由启动回填补齐
  await embedItemChunks(item.id, opts.userId);
  return item;
}

/** 索引一份项目资料：pending → done / failed（含原因）；入库前脱敏，遮蔽片段数记到 redactCount */
export async function indexDocument(doc: Document, opts: IndexOptions = {}): Promise<Document> {
  await prisma.document.update({ where: { id: doc.id }, data: { parseStatus: 'pending', parseError: null, redactCount: 0 } });
  let status: 'done' | 'failed' = 'done';
  let error: string | null = null;
  let redactCount = 0;
  try {
    const root = path.resolve(uploadsRoot());
    const file = path.resolve(doc.storagePath);
    if (!file.startsWith(root + path.sep)) throw new Error('非法的文件路径');
    const buf = await readFile(file);
    const r = await extractText(doc.name, new Uint8Array(buf));
    if (r.status !== 'ok') {
      status = 'failed';
      error = r.error ?? `解析失败（${r.status}）`;
    } else if (!r.text.trim()) {
      status = 'failed';
      error = '未抽取到文本内容';
    } else {
      const redacted = redactText(r.text, (await getSettings()).knowledge);
      redactCount = redacted.count;
      await upsertKnowledgeItem({
        source: `document:${doc.id}`,
        kind: 'document',
        title: doc.name,
        content: redacted.text,
        projectId: doc.projectId,
        tags: [],
      }, opts);
    }
  } catch (e) {
    status = 'failed';
    error = e instanceof Error ? e.message : String(e);
  }
  return prisma.document.update({ where: { id: doc.id }, data: { parseStatus: status, parseError: error, redactCount } });
}

/** 按当前脱敏设置重建全部项目资料的知识索引（规则变更后使用）；逐份串行避免大文件并发占内存，返回统计 */
export async function reindexAllDocuments(): Promise<{ total: number; redacted: number; failed: number }> {
  const docs = await prisma.document.findMany({ orderBy: { createdAt: 'asc' } });
  let redacted = 0;
  let failed = 0;
  for (const doc of docs) {
    const r = await indexDocument(doc);
    if (r.parseStatus === 'failed') failed += 1;
    if (r.redactCount > 0) redacted += 1;
  }
  return { total: docs.length, redacted, failed };
}

/** 单个 SKILL.md → kind=methodology；tags = 所属域 knowledge_tags + frontmatter tags */
export async function indexSkillItem(skill: SkillMeta, registry: Registry, opts: IndexOptions = {}) {
  const tags = new Set<string>(registry.domains.get(skill.domain ?? '')?.knowledge_tags ?? []);
  const raw = await readFile(skill.path, 'utf8').catch(() => '');
  const fm = parseSimpleFrontmatter(raw).meta;
  if (Array.isArray(fm.tags)) fm.tags.forEach((t) => tags.add(t));
  else if (typeof fm.tags === 'string') tags.add(fm.tags);
  const content = `# ${skill.name}\n\n${skill.description}\n\n${skill.body}`.trim();
  return upsertKnowledgeItem(
    {
      source: `skill:${skill.id}`,
      kind: 'methodology',
      title: skill.name,
      content,
      domainId: skill.domain,
      tags: [...tags],
    },
    opts,
  );
}

/** 每个 SKILL.md → kind=methodology；返回条数 */
export async function indexMethodology(catalog: ContentCatalog, registry: Registry): Promise<number> {
  let n = 0;
  for (const skill of catalog.skills.values()) {
    await indexSkillItem(skill, registry);
    n++;
  }
  return n;
}

/** capabilities/knowledge/<dir>/<name>.md → case / benchmark / industry（dir 不在知识目录内时抛 422） */
export async function indexKnowledgeFile(dir: string, name: string, opts: IndexOptions = {}) {
  const kind = KNOWLEDGE_DIRS[dir];
  if (!kind) throw new ApiError(422, 'KNOWLEDGE_SOURCE_INVALID', `未知的知识目录：${dir}`);
  const raw = await readFile(path.join(capabilitiesDir(), 'knowledge', dir, name), 'utf8');
  const { meta, body } = parseSimpleFrontmatter(raw);
  const tags = Array.isArray(meta.tags) ? meta.tags : typeof meta.tags === 'string' ? [meta.tags] : [];
  return upsertKnowledgeItem(
    {
      source: fileSource(dir, name),
      kind,
      title: typeof meta.title === 'string' ? meta.title : name.replace(/\.md$/i, ''),
      content: `# ${typeof meta.title === 'string' ? meta.title : name}\n\n${body}`.trim(),
      domainId: typeof meta.domain === 'string' ? meta.domain : null,
      tags,
    },
    opts,
  );
}

/** 列出 capabilities/knowledge/{cases,benchmarks,industries}/*.md（目录不存在时跳过），按目录 / 文件名排序 */
async function listKnowledgeFiles(): Promise<{ dir: string; name: string }[]> {
  const files: { dir: string; name: string }[] = [];
  for (const dir of Object.keys(KNOWLEDGE_DIRS)) {
    let names: string[];
    try {
      names = await readdir(path.join(capabilitiesDir(), 'knowledge', dir));
    } catch {
      continue;
    }
    for (const name of names.filter((f) => /\.md$/i.test(f)).sort()) files.push({ dir, name });
  }
  return files;
}

/** capabilities/knowledge/{cases,benchmarks,industries}/*.md → case / benchmark / industry；返回条数 */
export async function indexKnowledgeFiles(): Promise<number> {
  const files = await listKnowledgeFiles();
  for (const f of files) await indexKnowledgeFile(f.dir, f.name);
  return files.length;
}

/** 当前应存在的全局知识来源：skill:<id> × 能力目录 + file:knowledge/<dir>/<name> × 知识库文件 */
function globalKnowledgeSources(catalog: ContentCatalog, files: { dir: string; name: string }[]): string[] {
  return [...[...catalog.skills.keys()].map((id) => `skill:${id}`), ...files.map((f) => fileSource(f.dir, f.name))];
}

/** 纯函数：来源不在当前来源集合内的条目即为孤儿（便于单测）；手动条目（manual:）不来自文件，永不视为孤儿 */
export function orphanItemIds(existing: { id: string; source: string }[], currentSources: string[]): string[] {
  const current = new Set(currentSources);
  return existing.filter((e) => !e.source.startsWith(MANUAL_SOURCE_PREFIX) && !current.has(e.source)).map((e) => e.id);
}

/** 清理孤儿知识条目：来源已不在能力目录 / 知识库文件中的全局条目，以及对应资料已不存在的 document 条目（分块随条目级联删除）；返回各类删除数 */
export async function pruneOrphanKnowledgeItems(currentSources: string[]): Promise<{ global: number; documents: number }> {
  const [globals, docs] = await Promise.all([
    prisma.knowledgeItem.findMany({ where: { projectId: null, kind: { in: GLOBAL_KINDS } }, select: { id: true, source: true } }),
    prisma.knowledgeItem.findMany({ where: { kind: 'document', source: { startsWith: 'document:' } }, select: { id: true, source: true } }),
  ]);
  const staleGlobals = orphanItemIds(globals, currentSources);
  const docIds = docs.map((d) => d.source.slice('document:'.length));
  const alive = new Set<string>();
  if (docIds.length) {
    for (const d of await prisma.document.findMany({ where: { id: { in: docIds } }, select: { id: true } })) alive.add(d.id);
  }
  const staleDocs = docs.filter((d) => !alive.has(d.source.slice('document:'.length))).map((d) => d.id);
  const ids = [...staleGlobals, ...staleDocs];
  if (ids.length) await prisma.knowledgeItem.deleteMany({ where: { id: { in: ids } } });
  return { global: staleGlobals.length, documents: staleDocs.length };
}

/** 按当前能力目录与知识库文件清理孤儿条目（启动索引与管理员手动清理共用） */
export async function pruneStaleKnowledgeItems(catalog: ContentCatalog): Promise<{ global: number; documents: number }> {
  return pruneOrphanKnowledgeItems(globalKnowledgeSources(catalog, await listKnowledgeFiles()));
}

export interface ReindexResult {
  /** 重建后的条目（资料解析失败时为原条目） */
  item: KnowledgeItem;
  /** 仅 document 类型：资料解析状态与失败原因 */
  parseStatus: string | null;
  parseError: string | null;
}

/** 按 source 重建单个知识条目（强制重建分块）：document:<id> / skill:<id> / file:knowledge/<dir>/<name> / manual:<uuid>（按已存正文重建）；其它来源 422 */
export async function reindexKnowledgeItem(item: { id: string; source: string }): Promise<ReindexResult> {
  const opts: IndexOptions = { force: true };
  if (item.source.startsWith(MANUAL_SOURCE_PREFIX)) {
    // 手动条目没有来源文件：按已保存的正文重建分块
    const full = await prisma.knowledgeItem.findUnique({ where: { id: item.id } });
    if (!full) throw new ApiError(404, 'KNOWLEDGE_ITEM_NOT_FOUND', '知识条目不存在或已删除');
    return { item: await upsertKnowledgeItem({ source: full.source, kind: full.kind as KnowledgeKind, title: full.title, content: full.content, projectId: full.projectId, domainId: full.domainId, tags: full.tags }, opts), parseStatus: null, parseError: null };
  }
  if (item.source.startsWith('document:')) {
    const doc = await prisma.document.findUnique({ where: { id: item.source.slice('document:'.length) } });
    if (!doc) throw new ApiError(422, 'KNOWLEDGE_SOURCE_INVALID', '对应的项目资料已删除，无法重建；该条目会在下次启动时自动清理');
    const r = await indexDocument(doc, opts);
    const current = (await prisma.knowledgeItem.findUnique({ where: { source: item.source } })) ?? null;
    if (!current) throw new ApiError(422, 'KNOWLEDGE_SOURCE_INVALID', r.parseError ?? '资料解析失败，未能生成知识条目');
    return { item: current, parseStatus: r.parseStatus, parseError: r.parseError };
  }
  if (item.source.startsWith('skill:')) {
    const { catalog, registry } = await getRegistry();
    const skill = catalog.skills.get(item.source.slice('skill:'.length));
    if (!skill) throw new ApiError(422, 'KNOWLEDGE_SOURCE_INVALID', '对应的 Skill 已不在能力目录中，无法重建；该条目会在下次启动时自动清理');
    return { item: await indexSkillItem(skill, registry, opts), parseStatus: null, parseError: null };
  }
  if (item.source.startsWith('file:knowledge/')) {
    const [, dir, name] = /^file:knowledge\/([a-z]+)\/([^/\\]+\.md)$/i.exec(item.source) ?? [];
    if (!dir || !name || name.includes('..')) throw new ApiError(422, 'KNOWLEDGE_SOURCE_INVALID', `无法识别的知识来源：${item.source}`);
    return { item: await indexKnowledgeFile(dir, name, opts), parseStatus: null, parseError: null };
  }
  throw new ApiError(422, 'KNOWLEDGE_SOURCE_INVALID', `无法识别的知识来源：${item.source}`);
}

/** 手动条目的新建 / 编辑入参（接口校验）：类型不含项目资料，项目资料只能来自上传文档；projectId 有值 = 项目私有（仅该项目检索命中），空 = 全局共享 */
export const ManualItemSchema = z.object({
  title: z.string().trim().min(1).max(200),
  kind: z.enum(MANUAL_KINDS),
  content: z.string().trim().min(1).max(200_000),
  domainId: z.string().trim().max(100).nullable().optional(),
  projectId: z.string().trim().max(100).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(20).default([]),
});
export type ManualItemInput = z.infer<typeof ManualItemSchema>;

/** 手动条目可上传的文件类型（服务端抽取文本为正文） */
export const MANUAL_UPLOAD_EXTS = ['.md', '.txt', '.docx', '.pdf'];

/** 手动条目上传文件 → 正文：抽取文本后按当前脱敏设置脱敏（遮蔽片段数记到 redactCount）；格式不支持 / 解析失败 / 无文本 422 */
export async function parseKnowledgeUpload(name: string, bytes: Uint8Array): Promise<{ content: string; redactCount: number }> {
  const ext = path.extname(name).toLowerCase();
  if (!MANUAL_UPLOAD_EXTS.includes(ext)) throw new ApiError(422, 'KNOWLEDGE_FILE_UNSUPPORTED', `不支持的文件类型（仅支持 ${MANUAL_UPLOAD_EXTS.join(' / ')}）：${name}`);
  const r = await extractText(name, bytes);
  if (r.status !== 'ok') throw new ApiError(422, 'KNOWLEDGE_FILE_PARSE_FAILED', `文件解析失败：${r.error ?? r.status}`);
  const redacted = redactText(r.text, (await getSettings()).knowledge);
  const content = redacted.text.trim();
  if (!content) throw new ApiError(422, 'KNOWLEDGE_FILE_EMPTY', `文件未抽取到文本内容：${name}`);
  return { content, redactCount: redacted.count };
}

/**
 * 读取并校验手动条目的新建 / 编辑入参：application/json 直接按 schema 校验；multipart/form-data 时字段 title / kind / domainId / projectId / tags（逗号分隔）
 * 同 JSON，另可带 file（md / txt / docx / pdf，服务端解析并脱敏后作为正文，标题留空时取文件名）；正文与文件同时提供 422；所属项目须存在
 */
export async function readManualItemInput(req: Request): Promise<{ input: ManualItemInput; redactCount: number }> {
  if (!req.headers.get('content-type')?.includes('multipart/form-data')) {
    const input = parseWith(ManualItemSchema, await readJson(req));
    await assertProjectExists(input.projectId);
    return { input, redactCount: 0 };
  }
  const form = await req.formData();
  const file = form.get('file');
  const field = (key: string) => {
    const v = form.get(key);
    return typeof v === 'string' ? v : '';
  };
  let content = field('content');
  let redactCount = 0;
  let upload: File | null = null;
  if (file instanceof File) {
    if (content.trim()) throw new ApiError(422, 'KNOWLEDGE_FILE_AND_CONTENT', '正文与文件只能二选一');
    if (file.size > MAX_UPLOAD_BYTES) throw new ApiError(413, 'TOO_LARGE', `文件 ${file.name} 超过 20MB`);
    upload = file;
    ({ content, redactCount } = await parseKnowledgeUpload(file.name, new Uint8Array(await file.arrayBuffer())));
  }
  const input = parseWith(ManualItemSchema, {
    title: field('title').trim() || (upload ? upload.name.replace(/\.[^.]+$/, '') : ''),
    kind: field('kind'),
    content,
    domainId: field('domainId') || null,
    projectId: field('projectId') || null,
    tags: field('tags').split(/[,，]/).map((t) => t.trim()).filter(Boolean),
  });
  await assertProjectExists(input.projectId);
  return { input, redactCount };
}

/** 所属项目须存在（留空 / null = 全局共享） */
async function assertProjectExists(projectId: string | null | undefined): Promise<void> {
  if (!projectId) return;
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) throw new ApiError(422, 'PROJECT_NOT_FOUND', `未知的项目：${projectId}`);
}

/**
 * 手动条目（管理员在知识条目页新建 / 编辑）：新建按 source = manual:<uuid> 入库；编辑仅限手动条目（其它来源 422），
 * 正文未变时只更新标题 / 类型 / 主题域 / 所属项目 / 标签（不重建分块、不重新向量化），正文变化时按新正文重建。
 */
export async function saveManualKnowledgeItem(input: ManualItemInput, opts: { id?: string; userId?: string } = {}) {
  if (!opts.id) {
    return upsertKnowledgeItem({ ...input, source: `${MANUAL_SOURCE_PREFIX}${randomUUID()}` }, { force: true, userId: opts.userId });
  }
  const existing = await prisma.knowledgeItem.findUnique({ where: { id: opts.id } });
  if (!existing) throw new ApiError(404, 'KNOWLEDGE_ITEM_NOT_FOUND', '知识条目不存在或已删除');
  if (!existing.source.startsWith(MANUAL_SOURCE_PREFIX)) throw new ApiError(422, 'KNOWLEDGE_SOURCE_INVALID', '只能编辑手动创建的知识条目；来自能力目录 / 知识库文件 / 上传资料的条目请修改来源后重建');
  const meta = { title: input.title, kind: input.kind, domainId: input.domainId ?? null, projectId: input.projectId ?? null, tags: input.tags ?? [] };
  if (existing.contentHash === hashText(input.content)) return prisma.knowledgeItem.update({ where: { id: existing.id }, data: meta });
  return upsertKnowledgeItem({ ...input, source: existing.source }, { force: true, userId: opts.userId });
}

/** 删除手动条目（分块随条目级联删除）；非手动条目 422 */
export async function deleteManualKnowledgeItem(id: string): Promise<{ title: string; source: string; kind: string; projectId: string | null }> {
  const existing = await prisma.knowledgeItem.findUnique({ where: { id } });
  if (!existing) throw new ApiError(404, 'KNOWLEDGE_ITEM_NOT_FOUND', '知识条目不存在或已删除');
  if (!existing.source.startsWith(MANUAL_SOURCE_PREFIX)) throw new ApiError(422, 'KNOWLEDGE_SOURCE_INVALID', '只能删除手动创建的知识条目；来自能力目录 / 知识库文件的条目请删除来源后清理失效条目，项目资料请删除对应文档');
  await prisma.knowledgeItem.delete({ where: { id } });
  return { title: existing.title, source: existing.source, kind: existing.kind, projectId: existing.projectId };
}

let globalIndexed: Promise<void> | null = null;

/** 全局检索范围（projectId 为空）内全部条目的 [id, 内容哈希] 快照：索引前后不一致即知识有新增 / 修改 / 删除（含清理掉的孤儿） */
async function globalKnowledgeSnapshot(): Promise<string> {
  const rows = await prisma.knowledgeItem.findMany({ where: { projectId: null }, select: { id: true, contentHash: true }, orderBy: { id: 'asc' } });
  return JSON.stringify(rows);
}

/** 全局知识变更后自动重跑检索回归（动态加载评测模块，避免索引器静态依赖评测 / 模型代码）；无变化时跳过；失败只告警，门禁保持阻断 */
async function rerunRetrievalEvalQuietly(knowledgeChanged: boolean): Promise<void> {
  try {
    const r = await (await import('@/lib/evals')).rerunRetrievalEval({ knowledgeChanged });
    if (r.status === 'done') console.log(`[kb] 检索回归自动重跑：passed=${r.run.passed} failed=${r.run.failed}`);
    else if (r.status === 'unchanged') console.log('[kb] 全局知识与检索配置无变化，跳过检索回归重跑');
    else if (r.status === 'error') console.warn('[kb] 检索回归自动重跑失败（门禁保持阻断，请在评测页手动运行）：', r.error);
  } catch (e) {
    console.warn('[kb] 检索回归自动重跑失败（门禁保持阻断，请在评测页手动运行）：', e instanceof Error ? e.message : e);
  }
}

/** 进程内执行一次全局索引（方法论 + 知识库文件）并清理孤儿条目，知识内容有变化时自动重跑检索回归；失败只告警，不阻断启动 */
export function ensureGlobalKnowledgeIndexed(catalog: ContentCatalog, registry: Registry): Promise<void> {
  globalIndexed ??= (async () => {
    const t0 = Date.now();
    const before = await globalKnowledgeSnapshot();
    const skills = await indexMethodology(catalog, registry);
    const files = await indexKnowledgeFiles();
    // 索引后清理孤儿条目（Skill / 知识库文件已移除、资料已删除），避免过期内容继续参与全局检索
    const pruned = await pruneStaleKnowledgeItems(catalog);
    const changed = before !== (await globalKnowledgeSnapshot());
    console.log(`[kb] 全局知识索引完成：skills=${skills} files=${files} (${Date.now() - t0}ms)${changed ? '' : '，内容无变化'}`);
    if (pruned.global + pruned.documents > 0) console.log(`[kb] 清理过期知识条目：global=${pruned.global} documents=${pruned.documents}`);
    // 已配置 embedding 模型时，为尚无向量（旧分块 / 上次向量化失败 / 项目资料）或模型已变更的分块补齐向量，再做检索回归
    const emb = await backfillChunkEmbeddings();
    if (emb.embedded || emb.failed) console.log(`[kb] 知识分块向量化：embedded=${emb.embedded} failed=${emb.failed}`);
    // 新部署可能新增 / 修改 / 删除了知识条目：自动重跑检索回归，使门禁按最新内容判定；无变化时跳过（用例 / 配置变更导致的过期仍会重跑）
    await rerunRetrievalEvalQuietly(changed);
  })().catch((e) => {
    globalIndexed = null;
    console.warn('[kb] 全局知识索引失败（已跳过，不阻断启动）：', e instanceof Error ? e.message : e);
  });
  return globalIndexed;
}

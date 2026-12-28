// 知识索引：项目资料（document）/ 方法论（skill）/ 知识库样例（file）→ KnowledgeItem + KnowledgeChunk
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { prisma, type Document } from '@digintel/db';
import type { ContentCatalog, Registry } from '@digintel/core';
import { chunkText } from './chunk';
import { extractText } from './parse';
import { redactText } from './redact';
import { capabilitiesDir } from '../registry';
import { getSettings } from '../settings';
import { uploadsRoot } from '../uploads';

export type KnowledgeKind = 'methodology' | 'case' | 'benchmark' | 'industry' | 'document';

const KNOWLEDGE_DIRS: Record<string, KnowledgeKind> = { cases: 'case', benchmarks: 'benchmark', industries: 'industry' };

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

/** 按 source upsert；内容哈希未变化时跳过重建分块 */
export async function upsertKnowledgeItem(input: UpsertInput) {
  const contentHash = hashText(input.content);
  const existing = await prisma.knowledgeItem.findUnique({ where: { source: input.source } });
  if (existing?.contentHash === contentHash) return existing;

  const chunks = chunkText(input.content);
  return prisma.$transaction(async (tx) => {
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
}

/** 索引一份项目资料：pending → done / failed（含原因）；入库前脱敏，遮蔽片段数记到 redactCount */
export async function indexDocument(doc: Document): Promise<Document> {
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
      });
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

/** 每个 SKILL.md → kind=methodology；tags = 所属域 knowledge_tags + frontmatter tags */
export async function indexMethodology(catalog: ContentCatalog, registry: Registry): Promise<number> {
  let n = 0;
  for (const skill of catalog.skills.values()) {
    const tags = new Set<string>(registry.domains.get(skill.domain ?? '')?.knowledge_tags ?? []);
    const raw = await readFile(skill.path, 'utf8').catch(() => '');
    const fm = parseSimpleFrontmatter(raw).meta;
    if (Array.isArray(fm.tags)) fm.tags.forEach((t) => tags.add(t));
    else if (typeof fm.tags === 'string') tags.add(fm.tags);
    const content = `# ${skill.name}\n\n${skill.description}\n\n${skill.body}`.trim();
    await upsertKnowledgeItem({
      source: `skill:${skill.id}`,
      kind: 'methodology',
      title: skill.name,
      content,
      domainId: skill.domain,
      tags: [...tags],
    });
    n++;
  }
  return n;
}

/** capabilities/knowledge/{cases,benchmarks,industries}/*.md → case / benchmark / industry */
export async function indexKnowledgeFiles(): Promise<number> {
  let n = 0;
  for (const [dir, kind] of Object.entries(KNOWLEDGE_DIRS)) {
    const full = path.join(capabilitiesDir(), 'knowledge', dir);
    let names: string[];
    try {
      names = await readdir(full);
    } catch {
      continue;
    }
    for (const name of names.filter((f) => /\.md$/i.test(f)).sort()) {
      const raw = await readFile(path.join(full, name), 'utf8');
      const { meta, body } = parseSimpleFrontmatter(raw);
      const tags = Array.isArray(meta.tags) ? meta.tags : typeof meta.tags === 'string' ? [meta.tags] : [];
      await upsertKnowledgeItem({
        source: `file:knowledge/${dir}/${name}`,
        kind,
        title: typeof meta.title === 'string' ? meta.title : name.replace(/\.md$/i, ''),
        content: `# ${typeof meta.title === 'string' ? meta.title : name}\n\n${body}`.trim(),
        domainId: typeof meta.domain === 'string' ? meta.domain : null,
        tags,
      });
      n++;
    }
  }
  return n;
}

let globalIndexed: Promise<void> | null = null;

/** 进程内执行一次全局索引（方法论 + 知识库文件）；失败只告警，不阻断启动 */
export function ensureGlobalKnowledgeIndexed(catalog: ContentCatalog, registry: Registry): Promise<void> {
  globalIndexed ??= (async () => {
    const t0 = Date.now();
    const skills = await indexMethodology(catalog, registry);
    const files = await indexKnowledgeFiles();
    console.log(`[kb] 全局知识索引完成：skills=${skills} files=${files} (${Date.now() - t0}ms)`);
  })().catch((e) => {
    globalIndexed = null;
    console.warn('[kb] 全局知识索引失败（已跳过，不阻断启动）：', e instanceof Error ? e.message : e);
  });
  return globalIndexed;
}

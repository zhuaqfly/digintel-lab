import { beforeEach, describe, expect, it, vi } from 'vitest';

// 知识索引一致性：孤儿条目判定与清理（手动条目除外）、分块重建后的向量化触发、手动条目的新建 / 编辑 / 删除（数据库通过 mock 模拟）
const { itemFindMany, itemDeleteMany, documentFindMany, itemFindUnique, itemUpdate, itemDelete, tx } = vi.hoisted(() => {
  const tx = { knowledgeItem: { upsert: vi.fn() }, knowledgeChunk: { deleteMany: vi.fn(), createMany: vi.fn() } };
  return { itemFindMany: vi.fn(), itemDeleteMany: vi.fn(), documentFindMany: vi.fn(), itemFindUnique: vi.fn(), itemUpdate: vi.fn(), itemDelete: vi.fn(), tx };
});
vi.mock('@digintel/db', () => ({
  prisma: { knowledgeItem: { findMany: itemFindMany, deleteMany: itemDeleteMany, findUnique: itemFindUnique, update: itemUpdate, delete: itemDelete }, document: { findMany: documentFindMany }, knowledgeChunk: {}, $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) },
  Prisma: {},
}));
const { embedItemChunks } = vi.hoisted(() => ({ embedItemChunks: vi.fn() }));
vi.mock('./vectors', () => ({ embedItemChunks, backfillChunkEmbeddings: vi.fn() }));

import { ApiError } from '../api';
import { deleteManualKnowledgeItem, hashText, orphanItemIds, pruneOrphanKnowledgeItems, saveManualKnowledgeItem, upsertKnowledgeItem } from './indexer';

beforeEach(() => {
  itemFindMany.mockReset();
  itemDeleteMany.mockReset();
  documentFindMany.mockReset();
  itemFindUnique.mockReset();
  itemUpdate.mockReset();
  itemDelete.mockReset();
  embedItemChunks.mockReset();
  embedItemChunks.mockResolvedValue(undefined);
  tx.knowledgeItem.upsert.mockReset();
  tx.knowledgeChunk.deleteMany.mockReset();
  tx.knowledgeChunk.createMany.mockReset();
});

describe('orphanItemIds', () => {
  it('来源不在当前来源集合中的条目即为孤儿；手动条目（manual:）不来自文件，永不视为孤儿', () => {
    const existing = [{ id: 'a', source: 'skill:a' }, { id: 'b', source: 'skill:removed' }, { id: 'c', source: 'file:knowledge/cases/x.md' }, { id: 'm', source: 'manual:abc' }];
    expect(orphanItemIds(existing, ['skill:a', 'file:knowledge/cases/x.md'])).toEqual(['b']);
    expect(orphanItemIds(existing, ['skill:a', 'skill:removed', 'file:knowledge/cases/x.md'])).toEqual([]);
    expect(orphanItemIds([{ id: 'm', source: 'manual:abc' }], [])).toEqual([]);
  });
});

describe('pruneOrphanKnowledgeItems', () => {
  it('全局条目只看 projectId 为空的非资料类型；资料条目按 document 是否仍存在判定', async () => {
    itemFindMany.mockImplementation(async (args: { where: { kind: unknown } }) =>
      args.where.kind === 'document' ? [{ id: 'd1', source: 'document:doc1' }, { id: 'd2', source: 'document:doc2' }] : [{ id: 'g1', source: 'skill:live' }, { id: 'g2', source: 'skill:gone' }],
    );
    documentFindMany.mockResolvedValue([{ id: 'doc1' }]);
    const r = await pruneOrphanKnowledgeItems(['skill:live']);
    expect(r).toEqual({ global: 1, documents: 1 });
    expect(itemFindMany.mock.calls[0][0].where).toEqual({ projectId: null, kind: { in: ['methodology', 'case', 'benchmark', 'industry'] } });
    expect(itemFindMany.mock.calls[1][0].where).toEqual({ kind: 'document', source: { startsWith: 'document:' } });
    expect(documentFindMany).toHaveBeenCalledWith({ where: { id: { in: ['doc1', 'doc2'] } }, select: { id: true } });
    expect(itemDeleteMany).toHaveBeenCalledWith({ where: { id: { in: ['g2', 'd2'] } } });
  });

  it('没有孤儿时不执行删除', async () => {
    itemFindMany.mockResolvedValue([]);
    expect(await pruneOrphanKnowledgeItems(['skill:live'])).toEqual({ global: 0, documents: 0 });
    expect(documentFindMany).not.toHaveBeenCalled();
    expect(itemDeleteMany).not.toHaveBeenCalled();
  });
});

describe('upsertKnowledgeItem', () => {
  it('内容哈希未变化 → 直接返回已有条目，不重建分块也不向量化；变化 → 重建分块后向量化该条目', async () => {
    const input = { source: 'skill:a', kind: 'methodology' as const, title: 'T', content: '# T\n\n新内容' };
    const existing = { id: 'i1', contentHash: hashText(input.content) };
    itemFindUnique.mockResolvedValueOnce(existing);
    expect(await upsertKnowledgeItem(input)).toBe(existing);
    expect(tx.knowledgeChunk.deleteMany).not.toHaveBeenCalled();
    expect(embedItemChunks).not.toHaveBeenCalled();

    itemFindUnique.mockResolvedValueOnce({ id: 'i1', contentHash: 'stale' });
    tx.knowledgeItem.upsert.mockResolvedValue({ id: 'i1' });
    expect(await upsertKnowledgeItem(input)).toEqual({ id: 'i1' });
    expect(tx.knowledgeChunk.deleteMany).toHaveBeenCalledWith({ where: { itemId: 'i1' } });
    expect(tx.knowledgeChunk.createMany).toHaveBeenCalledWith({ data: [{ itemId: 'i1', seq: 0, text: '# T\n\n新内容' }] });
    expect(embedItemChunks).toHaveBeenCalledWith('i1', undefined);
  });
});

describe('saveManualKnowledgeItem / deleteManualKnowledgeItem', () => {
  const input = { title: '手动案例', kind: 'case' as const, content: '# 手动案例\n\n正文', domainId: 'data-governance', tags: ['零售'] };

  it('新建：source = manual:<uuid> 强制重建分块，向量化记到操作用户', async () => {
    itemFindUnique.mockResolvedValue(null);
    tx.knowledgeItem.upsert.mockResolvedValue({ id: 'm1' });
    expect(await saveManualKnowledgeItem(input, { userId: 'u1' })).toEqual({ id: 'm1' });
    const arg = tx.knowledgeItem.upsert.mock.calls[0][0] as { where: { source: string }; create: Record<string, unknown> };
    expect(arg.where.source).toMatch(/^manual:[0-9a-f-]{36}$/);
    expect(arg.create).toMatchObject({ kind: 'case', title: '手动案例', domainId: 'data-governance', tags: ['零售'], projectId: null });
    expect(embedItemChunks).toHaveBeenCalledWith('m1', 'u1');
  });

  it('编辑：非手动条目 422；正文未变只更新元信息（不重建分块 / 不向量化）；正文变化按新正文重建', async () => {
    const manual = { id: 'm1', source: 'manual:x', projectId: null, contentHash: hashText(input.content) };
    itemFindUnique.mockResolvedValueOnce({ id: 's1', source: 'skill:a', contentHash: 'x' });
    await expect(saveManualKnowledgeItem(input, { id: 's1' })).rejects.toMatchObject({ status: 422 });
    expect(tx.knowledgeItem.upsert).not.toHaveBeenCalled();

    itemFindUnique.mockResolvedValueOnce(manual);
    itemUpdate.mockResolvedValue({ id: 'm1' });
    expect(await saveManualKnowledgeItem(input, { id: 'm1' })).toEqual({ id: 'm1' });
    expect(itemUpdate).toHaveBeenCalledWith({ where: { id: 'm1' }, data: { title: '手动案例', kind: 'case', domainId: 'data-governance', tags: ['零售'] } });
    expect(tx.knowledgeChunk.deleteMany).not.toHaveBeenCalled();
    expect(embedItemChunks).not.toHaveBeenCalled();

    itemFindUnique.mockResolvedValueOnce({ ...manual, contentHash: 'stale' });
    tx.knowledgeItem.upsert.mockResolvedValue({ id: 'm1' });
    await saveManualKnowledgeItem({ ...input, content: '新正文' }, { id: 'm1' });
    expect((tx.knowledgeItem.upsert.mock.calls[0][0] as { where: { source: string } }).where.source).toBe('manual:x');
    expect(tx.knowledgeChunk.deleteMany).toHaveBeenCalledWith({ where: { itemId: 'm1' } });
  });

  it('编辑不存在的条目 404；删除：非手动条目 422，手动条目删除后返回元信息', async () => {
    itemFindUnique.mockResolvedValueOnce(null);
    await expect(saveManualKnowledgeItem(input, { id: 'nope' })).rejects.toBeInstanceOf(ApiError);
    await expect(saveManualKnowledgeItem(input, { id: 'nope' })).rejects.toMatchObject({ status: 404 });

    itemFindUnique.mockResolvedValueOnce({ id: 's1', source: 'skill:a' });
    await expect(deleteManualKnowledgeItem('s1')).rejects.toMatchObject({ status: 422 });
    expect(itemDelete).not.toHaveBeenCalled();

    itemFindUnique.mockResolvedValueOnce({ id: 'm1', source: 'manual:x', title: '手动案例', kind: 'case' });
    expect(await deleteManualKnowledgeItem('m1')).toEqual({ title: '手动案例', source: 'manual:x', kind: 'case' });
    expect(itemDelete).toHaveBeenCalledWith({ where: { id: 'm1' } });
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

// 知识索引一致性：孤儿条目判定与清理（数据库通过 mock 模拟）
const { itemFindMany, itemDeleteMany, documentFindMany } = vi.hoisted(() => ({ itemFindMany: vi.fn(), itemDeleteMany: vi.fn(), documentFindMany: vi.fn() }));
vi.mock('@digintel/db', () => ({ prisma: { knowledgeItem: { findMany: itemFindMany, deleteMany: itemDeleteMany }, document: { findMany: documentFindMany } }, Prisma: {} }));

import { orphanItemIds, pruneOrphanKnowledgeItems } from './indexer';

beforeEach(() => {
  itemFindMany.mockReset();
  itemDeleteMany.mockReset();
  documentFindMany.mockReset();
});

describe('orphanItemIds', () => {
  it('来源不在当前来源集合中的条目即为孤儿', () => {
    const existing = [{ id: 'a', source: 'skill:a' }, { id: 'b', source: 'skill:removed' }, { id: 'c', source: 'file:knowledge/cases/x.md' }];
    expect(orphanItemIds(existing, ['skill:a', 'file:knowledge/cases/x.md'])).toEqual(['b']);
    expect(orphanItemIds(existing, ['skill:a', 'skill:removed', 'file:knowledge/cases/x.md'])).toEqual([]);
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

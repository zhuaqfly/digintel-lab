import { describe, expect, it, vi } from 'vitest';

vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));

import { canConfirmArtifact, filterApprovedArtifacts } from '@/lib/portal';

describe('portal', () => {
  it('门户交付物序列化只保留已审批（approved）', () => {
    const list = [
      { id: '1', status: 'approved' },
      { id: '2', status: 'draft' },
      { id: '3', status: 'in_review' },
      { id: '4', status: 'changes_requested' },
      { id: '5', status: 'approved' },
    ];
    expect(filterApprovedArtifacts(list).map((a) => a.id)).toEqual(['1', '5']);
    expect(filterApprovedArtifacts([])).toEqual([]);
  });

  it('确认收到仅对 approved 生效', () => {
    expect(canConfirmArtifact('approved')).toBe(true);
    for (const s of ['draft', 'in_review', 'changes_requested']) expect(canConfirmArtifact(s)).toBe(false);
  });
});

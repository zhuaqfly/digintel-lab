import { describe, expect, it, vi } from 'vitest';

vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));

import type { OntologyNode } from '@digintel/core';
import { nodeDeletionBlocker } from '@/lib/ontology';

const node = (attrs?: Record<string, unknown>): OntologyNode => ({ id: 'hbjt.cap.toll-audit', type: 'capability', name: '对账审计能力', status: 'hypothesis', attrs, enterpriseId: 'hbjt' });
const SYNCED = '该节点由咨询项目自动同步，请在对应项目中删除';

describe('nodeDeletionBlocker', () => {
  it('项目自动同步的节点（三个 attrs 任一为字符串）不可删', () => {
    expect(nodeDeletionBlocker(node({ platformProjectId: 'p1' }), null)).toBe(SYNCED);
    expect(nodeDeletionBlocker(node({ platformAssessmentId: 'a1' }), null)).toBe(SYNCED);
    expect(nodeDeletionBlocker(node({ platformArtifactId: 'art1' }), null)).toBe(SYNCED);
  });

  it('被项目绑定为咨询项目节点的不可删，提示中带项目名', () => {
    expect(nodeDeletionBlocker(node({ stage: 'pilot' }), { name: '数字化转型一期' })).toBe('节点被项目「数字化转型一期」引用，请先在项目中解除绑定');
    // 同步节点优先按同步规则拦截
    expect(nodeDeletionBlocker(node({ platformProjectId: 'p1' }), { name: 'X' })).toBe(SYNCED);
  });

  it('非字符串的 attrs 不视为同步标记；自由节点返回 null', () => {
    expect(nodeDeletionBlocker(node({ platformProjectId: 123, platformArtifactId: null }), null)).toBeNull();
    expect(nodeDeletionBlocker(node(), null)).toBeNull();
    expect(nodeDeletionBlocker({ ...node(), attrs: undefined }, null)).toBeNull();
  });
});

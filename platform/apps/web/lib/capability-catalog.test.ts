import { describe, expect, it, vi } from 'vitest';

// 纯函数测试：发布记录 → 在用状态（数据库部分由冒烟覆盖）
vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));

import { releaseStatesOf } from './capability-catalog';

describe('releaseStatesOf', () => {
  it('按 kind:id 归并 draft / gray / active，保留灰度比例', () => {
    const m = releaseStatesOf([
      { kind: 'skill', capabilityId: 'a', version: '1.0.0', status: 'active', grayPercent: 0 },
      { kind: 'skill', capabilityId: 'a', version: '1.1.0', status: 'gray', grayPercent: 10 },
      { kind: 'skill', capabilityId: 'a', version: '1.2.0', status: 'draft', grayPercent: 0 },
      { kind: 'agent', capabilityId: 'b', version: '2.0.0', status: 'active', grayPercent: 0 },
    ]);
    expect(m.get('skill:a')).toEqual({ active: { version: '1.0.0' }, gray: { version: '1.1.0', grayPercent: 10 }, draft: { version: '1.2.0' } });
    expect(m.get('agent:b')).toEqual({ active: { version: '2.0.0' }, gray: null, draft: null });
  });

  it('已回滚 / 已停用的记录不计入在用状态；无在用记录的能力不出现', () => {
    const m = releaseStatesOf([
      { kind: 'skill', capabilityId: 'x', version: '0.9.0', status: 'rolled_back', grayPercent: 0 },
      { kind: 'agent', capabilityId: 'y', version: '0.1.0', status: 'retired', grayPercent: 0 },
    ]);
    expect(m.size).toBe(0);
    expect(releaseStatesOf([]).size).toBe(0);
  });
});

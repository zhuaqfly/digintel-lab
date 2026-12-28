// 多租户纯函数：租户匹配与列表过滤（数据库 / 鉴权部分由 smoke 覆盖）
import { describe, expect, it, vi } from 'vitest';

vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));

import { ApiError } from '@/lib/api';
import { assertTenant, isTenantMatch, tenantFilter } from '@/lib/tenants';

describe('tenants', () => {
  it('isTenantMatch：同租户匹配，跨租户不匹配', () => {
    expect(isTenantMatch({ tenantId: 't1', isAdmin: false }, 't1')).toBe(true);
    expect(isTenantMatch({ tenantId: 't1', isAdmin: false }, 't2')).toBe(false);
  });

  it('isTenantMatch：管理员跨租户直通', () => {
    expect(isTenantMatch({ tenantId: 't1', isAdmin: true }, 't2')).toBe(true);
    expect(isTenantMatch({ tenantId: null, isAdmin: true }, 't2')).toBe(true);
  });

  it('isTenantMatch：双方均无租户视为匹配（存量数据），单方缺失不匹配', () => {
    expect(isTenantMatch({ tenantId: null, isAdmin: false }, null)).toBe(true);
    expect(isTenantMatch({ tenantId: null, isAdmin: false }, undefined)).toBe(true);
    expect(isTenantMatch({ tenantId: 't1', isAdmin: false }, null)).toBe(false);
    expect(isTenantMatch({ tenantId: null, isAdmin: false }, 't1')).toBe(false);
  });

  it('assertTenant：不匹配抛 403 TENANT_MISMATCH', () => {
    expect(() => assertTenant({ tenantId: 't1', isAdmin: false }, 't1')).not.toThrow();
    expect(() => assertTenant({ tenantId: 't1', isAdmin: true }, 't2')).not.toThrow();
    try {
      assertTenant({ tenantId: 't1', isAdmin: false }, 't2');
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect((e as ApiError).status).toBe(403);
      expect((e as ApiError).code).toBe('TENANT_MISMATCH');
    }
  });

  it('tenantFilter：非管理员固定本租户；管理员可筛选或看全部', () => {
    expect(tenantFilter({ tenantId: 't1', isAdmin: false })).toEqual({ tenantId: 't1' });
    expect(tenantFilter({ tenantId: 't1', isAdmin: false }, 't2')).toEqual({ tenantId: 't1' });
    expect(tenantFilter({ tenantId: null, isAdmin: false })).toEqual({ tenantId: null });
    expect(tenantFilter({ tenantId: 't1', isAdmin: true })).toEqual({});
    expect(tenantFilter({ tenantId: 't1', isAdmin: true }, 't2')).toEqual({ tenantId: 't2' });
    expect(tenantFilter({ tenantId: 't1', isAdmin: true }, null)).toEqual({});
  });
});

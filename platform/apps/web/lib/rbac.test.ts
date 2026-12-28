// RBAC 纯函数：角色等级比较（数据库 / 鉴权部分由 smoke 覆盖）
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({ cookies: () => { throw new Error('outside request scope'); } }));
vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));

import { canAccessProject, PORTAL_ROLE, ROLE_RANK, hasRole, rankOf } from '@/lib/rbac';

describe('rbac', () => {
  it('角色等级 owner > manager > consultant > viewer', () => {
    expect(ROLE_RANK.owner).toBeGreaterThan(ROLE_RANK.manager);
    expect(ROLE_RANK.manager).toBeGreaterThan(ROLE_RANK.consultant);
    expect(ROLE_RANK.consultant).toBeGreaterThan(ROLE_RANK.viewer);
  });

  it('rankOf：无角色为 -1', () => {
    expect(rankOf(null)).toBe(-1);
    expect(rankOf('viewer')).toBe(ROLE_RANK.viewer);
  });

  it('hasRole：达到最低角色即可', () => {
    expect(hasRole('viewer', 'viewer')).toBe(true);
    expect(hasRole('consultant', 'viewer')).toBe(true);
    expect(hasRole('owner', 'manager')).toBe(true);
    expect(hasRole('manager', 'owner')).toBe(false);
    expect(hasRole('viewer', 'consultant')).toBe(false);
    expect(hasRole(null, 'viewer')).toBe(false);
  });

  it('canAccessProject：client 仅可访问门户（viewer 起步的内部接口 403）', () => {
    expect(canAccessProject('client', false, PORTAL_ROLE)).toBe(true);
    expect(canAccessProject('client', false, 'viewer')).toBe(false);
    expect(canAccessProject('consultant', false, PORTAL_ROLE)).toBe(true);
    expect(canAccessProject('consultant', false, 'viewer')).toBe(true);
    expect(canAccessProject(null, false, PORTAL_ROLE)).toBe(false);
    expect(canAccessProject(null, true, 'viewer')).toBe(true);
    expect(PORTAL_ROLE).toBe('client');
  });
});

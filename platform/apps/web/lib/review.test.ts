import { describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({ cookies: () => { throw new Error('outside request scope'); } }));
vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));

import { ApiError } from '@/lib/api';
import type { Role } from '@/lib/roles';
import { ARTIFACT_STATUS_LABEL, artifactDeletionProblem, nextArtifactStatus } from '@/lib/review';

const expectError = (fn: () => unknown, status: number, code: string) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).status).toBe(status);
    expect((e as ApiError).code).toBe(code);
    return;
  }
  throw new Error('expected ApiError');
};

describe('nextArtifactStatus', () => {
  it('consultant 提交：draft / rejected → in_review', () => {
    expect(nextArtifactStatus('draft', 'submit', 'consultant')).toBe('in_review');
    expect(nextArtifactStatus('rejected', 'submit', 'consultant')).toBe('in_review');
  });

  it('in_review / approved 不可再提交（INVALID_TRANSITION）', () => {
    expectError(() => nextArtifactStatus('in_review', 'submit', 'consultant'), 422, 'INVALID_TRANSITION');
    expectError(() => nextArtifactStatus('approved', 'submit', 'owner'), 422, 'INVALID_TRANSITION');
  });

  it('owner / manager 审批：in_review → approved / rejected', () => {
    expect(nextArtifactStatus('in_review', 'approve', 'manager')).toBe('approved');
    expect(nextArtifactStatus('in_review', 'reject', 'owner')).toBe('rejected');
  });

  it('非 in_review 不可审批；consultant 审批 → 403', () => {
    expectError(() => nextArtifactStatus('draft', 'approve', 'manager'), 422, 'INVALID_TRANSITION');
    expectError(() => nextArtifactStatus('approved', 'reject', 'manager'), 422, 'INVALID_TRANSITION');
    expectError(() => nextArtifactStatus('in_review', 'approve', 'consultant'), 403, 'FORBIDDEN');
  });

  it('viewer / 非成员不能提交；未知状态 → INVALID_STATUS', () => {
    expectError(() => nextArtifactStatus('draft', 'submit', 'viewer'), 403, 'FORBIDDEN');
    expectError(() => nextArtifactStatus('draft', 'submit', null), 403, 'FORBIDDEN');
    expectError(() => nextArtifactStatus('archived', 'submit', 'owner'), 422, 'INVALID_STATUS');
  });

  it('四种状态均有中文标签', () => {
    expect(Object.keys(ARTIFACT_STATUS_LABEL).sort()).toEqual(['approved', 'draft', 'in_review', 'rejected']);
  });
});

describe('artifactDeletionProblem', () => {
  const IN_REVIEW = { code: 'ARTIFACT_LOCKED', message: '评审中的交付物不能删除，请等待评审结果' };
  const APPROVED = { code: 'ARTIFACT_LOCKED', message: '已通过的交付物不能删除' };
  const FORBIDDEN = { code: 'FORBIDDEN', message: '仅创建者或项目负责人可删除交付物' };

  it('评审中 / 已通过不可删（即使是有权限的人）', () => {
    expect(artifactDeletionProblem('in_review', { isCreator: true, role: 'owner', isAdmin: true })).toEqual(IN_REVIEW);
    expect(artifactDeletionProblem('approved', { isCreator: true, role: 'owner', isAdmin: true })).toEqual(APPROVED);
    // 状态优先于权限判断
    expect(artifactDeletionProblem('in_review', { isCreator: false, role: 'viewer', isAdmin: false })).toEqual(IN_REVIEW);
  });

  it('draft / rejected：创建者、owner、管理员可删', () => {
    for (const status of ['draft', 'rejected']) {
      expect(artifactDeletionProblem(status, { isCreator: true, role: 'consultant', isAdmin: false })).toBeNull();
      expect(artifactDeletionProblem(status, { isCreator: false, role: 'owner', isAdmin: false })).toBeNull();
      // 管理员非成员（role 为 null）也可删
      expect(artifactDeletionProblem(status, { isCreator: false, role: null, isAdmin: true })).toBeNull();
    }
  });

  it('draft / rejected：非创建者的 manager / consultant / viewer / 非成员 → FORBIDDEN', () => {
    const others: Array<Role | null> = ['manager', 'consultant', 'viewer', null];
    for (const role of others) {
      expect(artifactDeletionProblem('draft', { isCreator: false, role, isAdmin: false })).toEqual(FORBIDDEN);
    }
    expect(artifactDeletionProblem('rejected', { isCreator: false, role: 'manager', isAdmin: false })).toEqual(FORBIDDEN);
  });
});

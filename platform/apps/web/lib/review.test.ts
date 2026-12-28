import { describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({ cookies: () => { throw new Error('outside request scope'); } }));
vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));

import { ApiError } from '@/lib/api';
import { ARTIFACT_STATUS_LABEL, nextArtifactStatus } from '@/lib/review';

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

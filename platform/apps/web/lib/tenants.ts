// 多租户：单库 tenantId 行级隔离（User / Project 携带 tenantId）；管理员跨租户
import { ApiError } from '@/lib/api';
import type { AuthUser } from '@/lib/auth/server';
import type { Prisma } from '@digintel/db';

type TenantUser = Pick<AuthUser, 'tenantId' | 'isAdmin'>;

export function tenantIdOf(user: TenantUser): string | null {
  return user.tenantId;
}

/** 用户是否可访问某租户的数据：管理员直通；双方均无租户视为匹配（存量数据） */
export function isTenantMatch(user: TenantUser, tenantId: string | null | undefined): boolean {
  if (user.isAdmin) return true;
  return (user.tenantId ?? null) === (tenantId ?? null);
}

/** 断言租户一致，否则 403 TENANT_MISMATCH */
export function assertTenant(user: TenantUser, tenantId: string | null | undefined): void {
  if (!isTenantMatch(user, tenantId)) throw new ApiError(403, 'TENANT_MISMATCH', '无权访问其他租户的数据');
}

/** 列表过滤：非管理员固定本租户；管理员可按 tenantId 参数筛选（缺省看全部） */
export function tenantFilter(user: TenantUser, tenantId?: string | null): Prisma.ProjectWhereInput {
  if (user.isAdmin) return tenantId ? { tenantId } : {};
  return { tenantId: user.tenantId };
}

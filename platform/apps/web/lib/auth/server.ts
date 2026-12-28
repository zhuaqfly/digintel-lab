// 服务端当前用户：页面（返回 null）与 API（抛 401）两种用法
import { prisma } from '@digintel/db';
import { ApiError } from '@/lib/api';
import { getSessionUserId } from './session';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  isAdmin: boolean;
  /** 所属租户（管理员可跨租户） */
  tenantId: string | null;
  /** active | suspended | null（无租户） */
  tenantStatus: string | null;
}

export async function getAuthUser(): Promise<AuthUser | null> {
  const userId = await getSessionUserId();
  if (!userId) return null;
  const user = await prisma.user.findUnique({ where: { id: userId }, include: { tenant: { select: { status: true } } } });
  // 已停用的用户视为未登录
  if (!user || user.disabled) return null;
  return { id: user.id, email: user.email, name: user.name, isAdmin: user.isAdmin, tenantId: user.tenantId, tenantStatus: user.tenant?.status ?? null };
}

export async function requireUser(): Promise<AuthUser> {
  const user = await getAuthUser();
  if (!user) throw new ApiError(401, 'UNAUTHORIZED', '请先登录');
  // 停用租户的用户统一拒绝（管理员放行，以便重新启用租户）
  if (!user.isAdmin && user.tenantStatus === 'suspended') throw new ApiError(403, 'TENANT_SUSPENDED', '所属租户已停用，请联系管理员');
  return user;
}

/** 仅管理员可访问（评测、用量等管理功能） */
export async function requireAdmin(): Promise<AuthUser> {
  const user = await requireUser();
  if (!user.isAdmin) throw new ApiError(403, 'FORBIDDEN', '仅管理员可执行此操作');
  return user;
}

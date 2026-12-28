// RBAC：owner > manager > consultant > viewer；管理员直通
import { prisma, type Project } from '@digintel/db';
import { ApiError } from '@/lib/api';
import { requireUser, type AuthUser } from '@/lib/auth/server';
import { assertTenant } from '@/lib/tenants';
import { CONTRIBUTE_ROLES, hasRole, MANAGE_ROLES, rankOf, READ_ROLE, ROLE_LABEL, ROLE_RANK, type Role } from '@/lib/roles';

// 角色定义与纯函数位于 lib/roles.ts（客户端可用），此处转发以保持既有导入路径
export {
  CONTRIBUTE_ROLES,
  hasRole,
  MANAGE_ROLES,
  rankOf,
  READ_ROLE,
  ROLE_LABEL,
  ROLE_RANK,
  type Role,
};

/** 门户角色：client 及以上（任何成员）可访问客户门户 */
export const PORTAL_ROLE: Role = 'client';

/** 纯函数：成员角色是否达到最低要求（管理员直通） */
export function canAccessProject(role: Role | null, isAdmin: boolean, minRole: Role = READ_ROLE): boolean {
  return isAdmin || hasRole(role, minRole);
}

export interface ProjectAccess {
  user: AuthUser;
  project: Project;
  /** 成员角色；管理员非成员时为 null 但拥有全部权限 */
  role: Role | null;
  can(minRole: Role): boolean;
}

export async function requireProjectAccess(projectId: string, minRole: Role = READ_ROLE): Promise<ProjectAccess> {
  const user = await requireUser();
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new ApiError(404, 'NOT_FOUND', '项目不存在');
  // 租户隔离：非管理员只能访问本租户项目（管理员跨租户）
  assertTenant(user, project.tenantId);

  const membership = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: user.id } },
  });
  const role = (membership?.role as Role | undefined) ?? null;

  const allowed = canAccessProject(role, user.isAdmin, minRole);
  if (!allowed) {
    if (!membership) throw new ApiError(403, 'FORBIDDEN', '您不是该项目的成员');
    throw new ApiError(403, 'FORBIDDEN', `该操作需要${ROLE_LABEL[minRole]}及以上权限`);
  }

  const can = (min: Role) => canAccessProject(role, user.isAdmin, min);
  return { user, project, role, can };
}

/** 门户访问：client 及以上角色均可（内部接口要求 viewer 起步，客户无法访问） */
export async function requirePortalAccess(projectId: string): Promise<ProjectAccess> {
  return requireProjectAccess(projectId, PORTAL_ROLE);
}

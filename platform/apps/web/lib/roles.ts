// 角色定义与纯函数（客户端 / 服务端共用；不得引入服务端依赖）
export type Role = 'owner' | 'manager' | 'consultant' | 'viewer' | 'client';

/** client 低于 viewer：客户对接人只能访问门户，看不到内部内容 */
export const ROLE_RANK: Record<Role, number> = { client: 0, viewer: 1, consultant: 2, manager: 3, owner: 4 };

export const ROLE_LABEL: Record<Role, string> = {
  owner: '项目负责人',
  manager: '项目经理',
  consultant: '咨询顾问',
  viewer: '只读成员',
  client: '客户对接人',
};

/** 角色权限说明（团队面板展示） */
export const ROLE_DESC: Record<Role, string> = {
  owner: '拥有全部权限；可指定负责人与项目经理、移除成员、删除项目',
  manager: '确认阶段门禁、跳过/恢复阶段、审批交付物、添加成员并调整顾问/只读/客户角色',
  consultant: '参与对话、生成交付物、上传资料、创建与更新任务',
  viewer: '只读：可查看项目内容，不能对话、生成、上传或修改',
  client: '仅客户门户：查看已审批交付物、确认收到、上传资料；不可查看内部对话与草稿',
};

/** 团队面板中内部成员的分组顺序（客户对接人单独一组） */
export const TEAM_ROLE_ORDER: Role[] = ['owner', 'manager', 'consultant', 'viewer'];

export const MANAGE_ROLES: Role[] = ['owner', 'manager'];
export const CONTRIBUTE_ROLES: Role[] = ['owner', 'manager', 'consultant'];

export function rankOf(role: Role | null): number {
  return role ? ROLE_RANK[role] : -1;
}

/** 是否达到最低角色要求 */
export function hasRole(role: Role | null, minRole: Role): boolean {
  return rankOf(role) >= ROLE_RANK[minRole];
}

/** 可读角色（任何成员） */
export const READ_ROLE: Role = 'viewer';

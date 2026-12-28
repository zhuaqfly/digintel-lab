// 左侧菜单结构（按角色过滤）与面包屑（纯函数，便于单测）
export type NavIcon = 'folder' | 'library' | 'store' | 'flask' | 'chart' | 'dashboard' | 'users' | 'building' | 'settings' | 'scroll' | 'ontology' | 'book';

export interface NavItem {
  label: string;
  href: string;
  icon: NavIcon;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export interface NavRole {
  isAdmin: boolean;
  /** 仅客户对接人（无任何内部项目角色）：只显示客户门户 */
  portalOnly: boolean;
}

export const PORTAL_ONLY_NAV: NavGroup[] = [{ label: '客户门户', items: [{ label: '我的项目', href: '/portal', icon: 'folder' }] }];

export function navFor(role: NavRole): NavGroup[] {
  if (role.portalOnly && !role.isAdmin) return PORTAL_ONLY_NAV;
  const groups: NavGroup[] = [{ label: '工作台', items: [{ label: '企业转型总览', href: '/ontology', icon: 'chart' }, { label: '转型咨询项目', href: '/projects', icon: 'folder' }] }];
  // 本体模型为只读对象目录，所有角色可见；能力目录与能力发布仅管理员
  groups.push({
    label: '本体与能力',
    items: [
      { label: '本体模型', href: '/admin/ontology-model', icon: 'ontology' },
      ...(role.isAdmin
        ? ([
            { label: '能力目录', href: '/admin/capabilities', icon: 'library' },
            { label: '能力发布', href: '/admin/marketplace', icon: 'store' },
            { label: '知识条目', href: '/admin/knowledge', icon: 'book' },
          ] as NavItem[])
        : []),
    ],
  });
  if (role.isAdmin) {
    groups.push({
      label: '系统管理',
      items: [
        { label: '系统概览', href: '/admin', icon: 'dashboard' },
        { label: '用户管理', href: '/admin/users', icon: 'users' },
        { label: '租户管理', href: '/admin/tenants', icon: 'building' },
        { label: '模型与成本', href: '/admin/usage', icon: 'chart' },
        { label: '系统配置', href: '/admin/settings', icon: 'settings' },
        { label: '审计日志', href: '/admin/audit', icon: 'scroll' },
      ],
    });
  }
  return groups;
}

/** 菜单高亮：概览（/admin）仅精确匹配；其余匹配自身及子路径 */
export function isNavItemActive(pathname: string, href: string): boolean {
  if (href === '/admin') return pathname === '/admin';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export interface Crumb {
  label: string;
  /** 有 href 时可点击返回 */
  href?: string;
}

/** 不占菜单的工具页：由所属页面进入，面包屑展示「分组 / 所属页面 / 工具页」 */
const TOOL_PAGES: Record<string, { group: string; parent: Crumb; label: string }> = {
  '/admin/evals': { group: '本体与能力', parent: { label: '能力目录', href: '/admin/capabilities' }, label: '评测回归' },
};

/** 面包屑：分组 / 命中的菜单项 / 末级页面（新建、详情） */
export function breadcrumbFor(pathname: string, nav: NavGroup[]): Crumb[] {
  const tool = TOOL_PAGES[pathname];
  if (tool) return [{ label: tool.group }, tool.parent, { label: tool.label }];
  let group: NavGroup | null = null;
  let best: NavItem | null = null;
  for (const g of nav) {
    for (const it of g.items) {
      if (isNavItemActive(pathname, it.href) && (!best || it.href.length > best.href.length)) {
        best = it;
        group = g;
      }
    }
  }
  if (!best || !group) return [{ label: '首页' }];
  const crumbs: Crumb[] = [{ label: group.label }, { label: best.label, href: pathname === best.href ? undefined : best.href }];
  const tail = pathname.slice(best.href.length).split('/').filter(Boolean);
  if (tail.length) crumbs.push({ label: tail[tail.length - 1] === 'new' ? '新建' : '详情' });
  return crumbs;
}

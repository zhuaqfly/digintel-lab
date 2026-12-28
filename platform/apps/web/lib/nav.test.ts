import { describe, expect, it } from 'vitest';

import { breadcrumbFor, isNavItemActive, navFor } from './nav';

describe('navFor', () => {
  it('普通内部用户：工作台（企业转型总览 → 转型咨询项目）+ 本体与能力（仅本体模型）', () => {
    const nav = navFor({ isAdmin: false, portalOnly: false });
    expect(nav.map((g) => g.label)).toEqual(['工作台', '本体与能力']);
    expect(nav[0].items.map((i) => i.href)).toEqual(['/ontology', '/projects']);
    expect(nav[0].items.map((i) => i.label)).toEqual(['企业转型总览', '转型咨询项目']);
    expect(nav[1].items.map((i) => i.href)).toEqual(['/admin/ontology-model']);
  });

  it('管理员：三组菜单，本体与能力四项（评测回归降级为工具页，不占菜单），系统管理六项', () => {
    const nav = navFor({ isAdmin: true, portalOnly: false });
    expect(nav.map((g) => g.label)).toEqual(['工作台', '本体与能力', '系统管理']);
    expect(nav[1].items.map((i) => i.href)).toEqual(['/admin/ontology-model', '/admin/capabilities', '/admin/marketplace', '/admin/knowledge']);
    expect(nav[2].items.map((i) => i.href)).toEqual(['/admin', '/admin/users', '/admin/tenants', '/admin/usage', '/admin/settings', '/admin/audit']);
  });

  it('仅客户对接人：只显示客户门户；管理员不受 portalOnly 限制', () => {
    const portal = navFor({ isAdmin: false, portalOnly: true });
    expect(portal).toEqual([{ label: '客户门户', items: [{ label: '我的项目', href: '/portal', icon: 'folder' }] }]);
    expect(navFor({ isAdmin: true, portalOnly: true })).toHaveLength(3);
  });
});

describe('isNavItemActive', () => {
  it('/admin 仅精确匹配；其余匹配自身与子路径', () => {
    expect(isNavItemActive('/admin', '/admin')).toBe(true);
    expect(isNavItemActive('/admin/users', '/admin')).toBe(false);
    expect(isNavItemActive('/admin/users', '/admin/users')).toBe(true);
    expect(isNavItemActive('/admin/users/u1', '/admin/users')).toBe(true);
    expect(isNavItemActive('/admin/users-extra', '/admin/users')).toBe(false);
  });
});

describe('breadcrumbFor', () => {
  const adminNav = navFor({ isAdmin: true, portalOnly: false });

  it('菜单页：分组 / 菜单项（当前页不可点击）', () => {
    expect(breadcrumbFor('/admin/users', adminNav)).toEqual([{ label: '系统管理' }, { label: '用户管理' }]);
    expect(breadcrumbFor('/admin', adminNav)).toEqual([{ label: '系统管理' }, { label: '系统概览' }]);
  });

  it('详情 / 新建：追加末级，菜单项可点击返回', () => {
    expect(breadcrumbFor('/admin/users/u1', adminNav)).toEqual([{ label: '系统管理' }, { label: '用户管理', href: '/admin/users' }, { label: '详情' }]);
    expect(breadcrumbFor('/projects/new', adminNav)).toEqual([{ label: '工作台' }, { label: '转型咨询项目', href: '/projects' }, { label: '新建' }]);
  });

  it('工具页（不占菜单）：分组 / 所属页面（可返回） / 工具页', () => {
    expect(breadcrumbFor('/admin/evals', adminNav)).toEqual([{ label: '本体与能力' }, { label: '能力目录', href: '/admin/capabilities' }, { label: '评测回归' }]);
  });

  it('最长菜单项优先；未命中返回首页', () => {
    expect(breadcrumbFor('/admin/settings', adminNav)[1]).toEqual({ label: '系统配置' });
    expect(breadcrumbFor('/unknown', adminNav)).toEqual([{ label: '首页' }]);
    const portal = navFor({ isAdmin: false, portalOnly: true });
    expect(breadcrumbFor('/portal/projects/p1', portal)).toEqual([{ label: '客户门户' }, { label: '我的项目', href: '/portal' }, { label: '详情' }]);
  });
});

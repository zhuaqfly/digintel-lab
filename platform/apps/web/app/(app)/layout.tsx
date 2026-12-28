import { redirect } from 'next/navigation';
import { getAuthUser } from '@/lib/auth/server';
import { isPortalOnlyUser } from '@/lib/portal';
import { navFor } from '@/lib/nav';
import { AppShell } from '@/components/shell/AppShell';

export const dynamic = 'force-dynamic';

// 应用区（项目 / 管理 / 门户）统一外壳：未登录 → /login；菜单按角色生成
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getAuthUser();
  if (!user) redirect('/login');
  const nav = navFor({ isAdmin: user.isAdmin, portalOnly: await isPortalOnlyUser(user) });
  return (
    <AppShell user={{ name: user.name, email: user.email, isAdmin: user.isAdmin }} nav={nav}>
      {children}
    </AppShell>
  );
}

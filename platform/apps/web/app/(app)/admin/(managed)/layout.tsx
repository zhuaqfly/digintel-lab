import { redirect } from 'next/navigation';
import { getAuthUser } from '@/lib/auth/server';

// 管理页守卫：非管理员访问 → /projects（API 层另有 requireAdmin）；/admin/ontology-model 对所有角色开放，不在此分组内
export default async function ManagedAdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getAuthUser();
  if (!user) redirect('/login');
  if (!user.isAdmin) redirect('/projects');
  return <>{children}</>;
}

import { redirect } from 'next/navigation';
import { getAuthUser } from '@/lib/auth/server';
import { isPortalOnlyUser } from '@/lib/portal';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const user = await getAuthUser();
  if (!user) redirect('/login');
  // 仅客户对接人 → 客户门户；其余进入项目列表（服务端重定向，不引入 middleware）
  if (await isPortalOnlyUser(user)) redirect('/portal');
  redirect('/projects');
}

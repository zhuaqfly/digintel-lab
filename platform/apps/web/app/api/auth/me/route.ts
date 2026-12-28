import { json } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { isPortalOnlyUser } from '@/lib/portal';

export const dynamic = 'force-dynamic';

export const GET = async () => {
  const user = await requireUser();
  // portalOnly：仅客户对接人 → 登录后直接进入客户门户
  return json({ user, portalOnly: await isPortalOnlyUser(user) });
};

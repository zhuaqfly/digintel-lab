import { json } from '@/lib/api';
import { clearSessionCookie } from '@/lib/auth/session';

export const POST = async () => {
  await clearSessionCookie();
  return json({ ok: true });
};

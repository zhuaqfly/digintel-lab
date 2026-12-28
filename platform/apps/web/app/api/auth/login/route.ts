import { compare } from 'bcryptjs';
import { prisma } from '@digintel/db';
import { handle, json, parseWith, readJson } from '@/lib/api';
import { createSessionToken, setSessionCookie } from '@/lib/auth/session';
import { z } from 'zod';

const LoginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });

export const POST = handle(async (req) => {
  const { email, password } = parseWith(LoginSchema, await readJson(req));
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  const ok = user ? await compare(password, user.passwordHash) : false;
  if (!user || !ok) return json({ error: { code: 'INVALID_CREDENTIALS', message: '邮箱或密码错误' } }, { status: 401 });
  if (user.disabled) return json({ error: { code: 'USER_DISABLED', message: '账号已被停用，请联系管理员' } }, { status: 403 });

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await setSessionCookie(await createSessionToken(user.id));
  return json({ user: { id: user.id, email: user.email, name: user.name, isAdmin: user.isAdmin } });
});

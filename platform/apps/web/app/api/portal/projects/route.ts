// 客户门户：我参与的项目（client 及以上角色；管理员可见全部）
import { handle, json } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { listPortalProjects } from '@/lib/portal';
import { getRegistry } from '@/lib/registry';

export const dynamic = 'force-dynamic';

export const GET = handle(async () => {
  const user = await requireUser();
  const { registry } = await getRegistry();
  const projects = await listPortalProjects(user, (key) => registry.stageDefinitions.get(key)?.name ?? key);
  return json({ projects });
});

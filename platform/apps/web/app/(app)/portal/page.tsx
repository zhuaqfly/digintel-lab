import { redirect } from 'next/navigation';
import { getAuthUser } from '@/lib/auth/server';
import { PortalHome, PortalView } from '@/components/PortalView';
import { listPortalProjects } from '@/lib/portal';
import { getRegistry } from '@/lib/registry';

export const dynamic = 'force-dynamic';

export default async function PortalHomePage() {
  const user = await getAuthUser();
  if (!user) redirect('/login');
  const { registry } = await getRegistry();
  const projects = await listPortalProjects(user, (key) => registry.stageDefinitions.get(key)?.name ?? key);
  return (
    <PortalView title="我的项目">
      <PortalHome projects={projects} />
    </PortalView>
  );
}

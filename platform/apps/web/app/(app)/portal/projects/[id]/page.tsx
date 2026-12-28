import { notFound, redirect } from 'next/navigation';
import { prisma } from '@digintel/db';
import { getAuthUser } from '@/lib/auth/server';
import { PortalProjectPanel, PortalView } from '@/components/PortalView';
import { portalProjectDetail } from '@/lib/portal';
import { canAccessProject, PORTAL_ROLE } from '@/lib/rbac';
import { getRegistry } from '@/lib/registry';
import type { Role } from '@/lib/roles';

export const dynamic = 'force-dynamic';

export default async function PortalProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getAuthUser();
  if (!user) redirect('/login');

  // 门户访问：任何成员角色（client 及以上）或管理员
  const membership = await prisma.projectMember.findUnique({ where: { projectId_userId: { projectId: id, userId: user.id } } });
  if (!canAccessProject((membership?.role as Role | undefined) ?? null, user.isAdmin, PORTAL_ROLE)) {
    return (
      <PortalView title="无权访问">
        <div className="card p-10 text-center text-sm text-slate-500">您不是该项目的成员，请联系项目经理将您添加为「客户对接人」。</div>
      </PortalView>
    );
  }

  const { registry } = await getRegistry();
  const detail = await portalProjectDetail(id, (key) => registry.stageDefinitions.get(key)?.name ?? key);
  if (!detail) notFound();
  return (
    <PortalView title={detail.project.name}>
      <PortalProjectPanel detail={detail} />
    </PortalView>
  );
}

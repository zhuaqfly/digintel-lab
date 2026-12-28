import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { prisma } from '@digintel/db';
import { getAuthUser } from '@/lib/auth/server';
import { requireProjectAccess } from '@/lib/rbac';
import { Workspace } from '@/components/Workspace';

export const dynamic = 'force-dynamic';

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getAuthUser();
  if (!user) return null;
  const project = await prisma.project.findUnique({ where: { id } });
  if (!project) notFound();
  await requireProjectAccess(id);

  return (
    <Suspense fallback={null}>
      <Workspace projectId={id} />
    </Suspense>
  );
}

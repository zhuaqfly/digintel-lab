import { Prisma, prisma } from '@digintel/db';
import { handle, json, parseWith, readJson } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { serializeProject, serializeStage } from '@/lib/dto';
import { CreateProjectSchema, createProjectWithStages } from '@/lib/projects';
import { getRegistry } from '@/lib/registry';
import { tenantFilter } from '@/lib/tenants';

export const GET = handle(async (req) => {
  const user = await requireUser();
  // 租户过滤（管理员可按 tenantId 参数筛选）+ 非管理员仅本人创建 / 参与的项目
  const url = new URL(req.url);
  const where: Prisma.ProjectWhereInput = {
    AND: [tenantFilter(user, url.searchParams.get('tenantId')), ...(user.isAdmin ? [] : [{ OR: [{ createdById: user.id }, { members: { some: { userId: user.id } } }] }])],
  };
  // 列表附各阶段（名称 / 位置 / 状态）与所属企业名称，列表页据此画阶段进度
  const [projects, { registry }] = await Promise.all([prisma.project.findMany({ where, orderBy: { updatedAt: 'desc' }, include: { stages: { orderBy: { position: 'asc' } } } }), getRegistry()]);
  const enterpriseIds = [...new Set(projects.map((p) => p.enterpriseId).filter((id): id is string => !!id))];
  const enterprises = enterpriseIds.length ? await prisma.enterprise.findMany({ where: { id: { in: enterpriseIds } }, select: { id: true, name: true } }) : [];
  const enterpriseName = new Map(enterprises.map((e) => [e.id, e.name]));
  return json({
    projects: projects.map((p) => ({
      ...serializeProject(p, { enterpriseName: p.enterpriseId ? enterpriseName.get(p.enterpriseId) : null }),
      stages: p.stages.map((s) => ({ stageKey: s.stageKey, name: registry.stageDefinitions.get(s.stageKey)?.name ?? s.stageKey, position: s.position, status: s.status })),
    })),
  });
});

export const POST = handle(async (req) => {
  const user = await requireUser();
  const input = parseWith(CreateProjectSchema, await readJson(req));
  const project = await prisma.$transaction(async (tx) => createProjectWithStages(tx, input, user.id, user.tenantId));
  await prisma.conversation.create({ data: { projectId: project.id, title: '项目总对话' } });
  const { registry } = await getRegistry();
  return json({ project: { ...serializeProject(project), stages: project.stages.map((s) => serializeStage(s, registry)) } }, { status: 201 });
});

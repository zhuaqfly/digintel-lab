// 客户门户：以项目成员角色 client 实现；只暴露已审批交付物、阶段状态与资料上传（内部接口要求 viewer 起步）
import { prisma } from '@digintel/db';
import type { AuthUser } from '@/lib/auth/server';

/** 是否「仅门户用户」：非管理员且所有成员关系均为 client → 登录后直接进入 /portal */
export async function isPortalOnlyUser(user: Pick<AuthUser, 'id' | 'isAdmin'>): Promise<boolean> {
  if (user.isAdmin) return false;
  const memberships = await prisma.projectMember.findMany({ where: { userId: user.id }, select: { role: true } });
  return memberships.length > 0 && memberships.every((m) => m.role === 'client');
}

/** 门户只展示已审批交付物 */
export function filterApprovedArtifacts<T extends { status: string }>(artifacts: T[]): T[] {
  return artifacts.filter((a) => a.status === 'approved');
}

/** 客户仅可确认「已审批」交付物 */
export function canConfirmArtifact(status: string): boolean {
  return status === 'approved';
}

export function serializePortalArtifact(a: { id: string; title: string; kind: string; version: number; status: string; reviewedAt: Date | null; clientConfirmedAt: Date | null }) {
  return { id: a.id, title: a.title, kind: a.kind, version: a.version, status: a.status, reviewedAt: a.reviewedAt, clientConfirmedAt: a.clientConfirmedAt };
}

export interface PortalProjectCard {
  id: string;
  name: string;
  typeName: string;
  status: string;
  currentStageKey: string | null;
  currentStageName: string;
  /** 未完成任务数（todo / doing） */
  openTasks: number;
  updatedAt: Date;
}

/** 我参与的项目（成员或管理员）+ 阶段名 + 进行中任务数 */
export async function listPortalProjects(user: AuthUser, stageName: (stageKey: string) => string): Promise<PortalProjectCard[]> {
  const memberships = await prisma.projectMember.findMany({ where: { userId: user.id }, select: { projectId: true } });
  const projects = await prisma.project.findMany({
    where: user.isAdmin ? {} : { id: { in: memberships.map((m) => m.projectId) } },
    orderBy: { updatedAt: 'desc' },
    include: { _count: { select: { tasks: { where: { status: { not: 'done' } } } } } },
  });
  return projects.map((p) => ({
    id: p.id,
    name: p.name,
    typeName: p.typeName,
    status: p.status,
    currentStageKey: p.currentStageKey,
    currentStageName: p.currentStageKey ? stageName(p.currentStageKey) : '',
    openTasks: p._count.tasks,
    updatedAt: p.updatedAt,
  }));
}

export interface PortalStage {
  stageKey: string;
  name: string;
  position: number;
  status: string;
  doneAt: Date | null;
}

export interface PortalProjectDetail {
  project: { id: string; name: string; typeName: string; status: string; currentStageKey: string | null; clientProfile: unknown };
  stages: PortalStage[];
  artifacts: ReturnType<typeof serializePortalArtifact>[];
  documents: { id: string; name: string; size: number; parseStatus: string; createdAt: Date }[];
}

/** 门户项目详情：基本信息 + 阶段进度 + 已审批交付物 + 资料（服务端页面与 /api/portal 共用） */
export async function portalProjectDetail(projectId: string, stageName: (stageKey: string) => string): Promise<PortalProjectDetail | null> {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) return null;
  const [stages, artifacts, documents] = await Promise.all([
    prisma.projectStage.findMany({ where: { projectId }, orderBy: { position: 'asc' } }),
    prisma.artifact.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' } }),
    prisma.document.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' } }),
  ]);
  return {
    project: { id: project.id, name: project.name, typeName: project.typeName, status: project.status, currentStageKey: project.currentStageKey, clientProfile: project.clientProfile },
    stages: stages.map((s) => ({ stageKey: s.stageKey, name: stageName(s.stageKey), position: s.position, status: s.status, doneAt: s.doneAt })),
    artifacts: filterApprovedArtifacts(artifacts).map(serializePortalArtifact),
    documents: documents.map((d) => ({ id: d.id, name: d.name, size: d.size, parseStatus: d.parseStatus, createdAt: d.createdAt })),
  };
}

// 项目团队成员：贡献统计、序列化与负责人保护（项目详情与成员接口共用）
import { prisma, type ProjectMember } from '@digintel/db';
import { ApiError } from '@/lib/api';
import { ROLE_LABEL, type Role } from '@/lib/rbac';

export const memberUserSelect = { select: { id: true, name: true, email: true } } as const;

export type MemberRecord = ProjectMember & { user: { id: string; name: string; email: string } };

export interface MemberStats {
  /** 生成的交付物 */
  artifacts: number;
  /** 审批过的交付物 */
  reviews: number;
  /** 被指派的任务数 / 其中未完成数 */
  tasks: number;
  tasksOpen: number;
  /** 对话中的发言数 */
  messages: number;
}

export interface MemberRow {
  userId: string;
  name: string;
  email: string;
  role: string;
  roleLabel: string;
  joinedAt: string;
  stats: MemberStats;
}

const EMPTY_STATS: MemberStats = { artifacts: 0, reviews: 0, tasks: 0, tasksOpen: 0, messages: 0 };

/** 按用户聚合项目内的产出与参与情况（贡献统计） */
export async function loadMemberStats(projectId: string): Promise<Map<string, MemberStats>> {
  const [artifacts, reviews, tasks, messages] = await Promise.all([
    prisma.artifact.groupBy({ by: ['createdById'], where: { projectId }, _count: { _all: true } }),
    prisma.artifact.groupBy({ by: ['reviewedById'], where: { projectId, reviewedById: { not: null } }, _count: { _all: true } }),
    prisma.task.findMany({ where: { projectId, assigneeId: { not: null } }, select: { assigneeId: true, status: true } }),
    prisma.message.groupBy({ by: ['userId'], where: { conversation: { projectId }, role: 'user', userId: { not: null } }, _count: { _all: true } }),
  ]);
  const stats = new Map<string, MemberStats>();
  const entry = (userId: string) => {
    let s = stats.get(userId);
    if (!s) {
      s = { ...EMPTY_STATS };
      stats.set(userId, s);
    }
    return s;
  };
  for (const a of artifacts) entry(a.createdById).artifacts = a._count._all;
  for (const r of reviews) if (r.reviewedById) entry(r.reviewedById).reviews = r._count._all;
  for (const t of tasks) {
    if (!t.assigneeId) continue;
    const s = entry(t.assigneeId);
    s.tasks += 1;
    if (t.status !== 'done') s.tasksOpen += 1;
  }
  for (const m of messages) if (m.userId) entry(m.userId).messages = m._count._all;
  return stats;
}

export function serializeMembers(members: MemberRecord[], stats: Map<string, MemberStats>): MemberRow[] {
  return members.map((m) => ({
    userId: m.user.id,
    name: m.user.name,
    email: m.user.email,
    role: m.role,
    roleLabel: ROLE_LABEL[m.role as Role] ?? m.role,
    joinedAt: m.createdAt.toISOString(),
    stats: stats.get(m.user.id) ?? { ...EMPTY_STATS },
  }));
}

/** 项目必须始终保留至少一名负责人：把某成员降级 / 移除前检查是否还有其他负责人 */
export async function assertKeepOwner(projectId: string, userId: string): Promise<void> {
  const others = await prisma.projectMember.count({ where: { projectId, role: 'owner', userId: { not: userId } } });
  if (others === 0) throw new ApiError(422, 'LAST_OWNER', '项目必须保留至少一名负责人，请先把其他成员设为负责人');
}

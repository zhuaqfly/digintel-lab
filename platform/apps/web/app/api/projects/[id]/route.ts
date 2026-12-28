import { Prisma, prisma } from '@digintel/db';
import { ApiError, handle, json, parseWith, readJson } from '@/lib/api';
import { serializeProject, serializeStage } from '@/lib/dto';
import { releaseProjectDeliverableNodes, syncProjectDeliverableNodes } from '@/lib/deliverableSync';
import { loadSchema, primaryMaturityModel } from '@/lib/ontology';
import { loadMemberStats, memberUserSelect, serializeMembers } from '@/lib/members';
import { releaseProjectAssessmentNodes, syncProjectAssessmentNodes } from '@/lib/assessmentSync';
import { releaseEngagementNode, syncProjectEngagement } from '@/lib/projects';
import { getRegistry } from '@/lib/registry';
import { requireProjectAccess } from '@/lib/rbac';
import { z } from 'zod';

const PatchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  status: z.enum(['draft', 'active', 'closed']).optional(),
  clientProfile: z.record(z.string(), z.unknown()).optional(),
  /** null 表示解除关联 */
  enterpriseId: z.string().min(1).nullable().optional(),
  /** 绑定企业图中已有的咨询项目节点（须为同一企业的 engagement 节点）；null 表示解除绑定。缺省时由平台自动同步节点 */
  engagementNodeId: z.string().min(1).nullable().optional(),
});

export const GET = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const { project, user, role, can } = await requireProjectAccess(id);
  const stages = await prisma.projectStage.findMany({ where: { projectId: id }, orderBy: { position: 'asc' } });
  const [members, memberStats] = await Promise.all([
    prisma.projectMember.findMany({ where: { projectId: id }, include: { user: memberUserSelect }, orderBy: { createdAt: 'asc' } }),
    loadMemberStats(id),
  ]);
  const enterprise = project.enterpriseId ? await prisma.enterprise.findUnique({ where: { id: project.enterpriseId }, select: { name: true } }) : null;
  const schema = await loadSchema();
  const maturity = enterprise ? primaryMaturityModel(schema) : undefined;
  const { registry } = await getRegistry();
  const engagementNode = project.engagementNodeId ? await prisma.ontologyNode.findUnique({ where: { id: project.engagementNodeId }, select: { name: true } }) : null;
  return json({
    project: serializeProject(project, {
      enterpriseName: enterprise?.name,
      engagementNodeName: engagementNode?.name,
      maturity: maturity ? { dimensions: (maturity.dimensions ?? []).map((d) => d.name), levelNames: maturity.levels.map((l) => l.name) } : undefined,
    }),
    role,
    selfUserId: user.id,
    permissions: { manage: can('manager'), contribute: can('consultant') },
    // 与列表 / 流转接口一致：补入阶段名称、目的、门禁等模板字段
    stages: stages.map((s) => serializeStage(s, registry)),
    members: serializeMembers(members, memberStats),
  });
});

export const PATCH = handle(async (req, ctx) => {
  const { id } = await ctx.params;
  const { project: current } = await requireProjectAccess(id, 'manager');
  const patch = parseWith(PatchSchema, await readJson(req));
  if (patch.enterpriseId && !(await prisma.enterprise.findUnique({ where: { id: patch.enterpriseId }, select: { id: true } }))) {
    throw new ApiError(422, 'ENTERPRISE_UNKNOWN', '关联的企业不存在');
  }
  const project = await prisma.$transaction(async (tx) => {
    const data: Prisma.ProjectUpdateInput = {};
    if (patch.name !== undefined) data.name = patch.name;
    if (patch.status !== undefined) data.status = patch.status;
    if (patch.clientProfile !== undefined) data.clientProfile = patch.clientProfile as Prisma.InputJsonValue;
    if (patch.enterpriseId !== undefined) data.enterprise = patch.enterpriseId ? { connect: { id: patch.enterpriseId } } : { disconnect: true };
    if (patch.engagementNodeId !== undefined) {
      const enterpriseId = patch.enterpriseId === undefined ? current.enterpriseId : patch.enterpriseId;
      if (patch.engagementNodeId) {
        const node = await tx.ontologyNode.findUnique({ where: { id: patch.engagementNodeId } });
        if (!node || node.type !== 'engagement' || node.enterpriseId !== enterpriseId) throw new ApiError(422, 'ENGAGEMENT_NODE_INVALID', '咨询项目节点不存在或不属于该企业');
        data.engagementNode = { connect: { id: patch.engagementNodeId } };
      } else {
        data.engagementNode = { disconnect: true };
      }
      // 显式绑定 / 解绑：先释放原来自动创建的节点，之后不再自动创建
      if (current.engagementNodeId !== patch.engagementNodeId) await releaseEngagementNode(tx, current);
    }
    const updated = await tx.project.update({ where: { id }, data });
    if (patch.engagementNodeId !== undefined) {
      // 显式绑定 / 解绑：换企业时交付物实例随项目迁移到新企业的图；同一企业内重算 产出 边的起点
      if (patch.enterpriseId !== undefined) await releaseProjectDeliverableNodes(tx, id, current.enterpriseId);
      await syncProjectDeliverableNodes(tx, updated);
      return updated;
    }
    const engagementNodeId = await syncProjectEngagement(tx, updated);
    const final = engagementNodeId === updated.engagementNodeId ? updated : await tx.project.update({ where: { id }, data: { engagementNodeId } });
    // 换企业：评估结论与交付物实例节点随项目迁移到新企业的图
    if (patch.enterpriseId !== undefined) {
      await releaseProjectAssessmentNodes(tx, id, current.enterpriseId);
      await releaseProjectDeliverableNodes(tx, id, current.enterpriseId);
      await syncProjectAssessmentNodes(tx, final);
      await syncProjectDeliverableNodes(tx, final);
    }
    return final;
  });
  return json({ project: serializeProject(project) });
});

export const DELETE = handle(async (_req, ctx) => {
  const { id } = await ctx.params;
  const { project } = await requireProjectAccess(id, 'owner');
  await prisma.$transaction(async (tx) => {
    await releaseEngagementNode(tx, project);
    await releaseProjectAssessmentNodes(tx, id, project.enterpriseId);
    await releaseProjectDeliverableNodes(tx, id, project.enterpriseId);
    await tx.project.delete({ where: { id } });
  });
  return json({ ok: true });
});

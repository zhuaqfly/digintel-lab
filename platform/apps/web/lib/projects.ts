// 项目创建：输入校验 + 按生命周期模板固化阶段快照（从 route 文件抽出，Next 要求 route 只导出处理器）
import { Prisma } from '@digintel/db';
import { z } from 'zod';
import { ApiError } from '@/lib/api';
import { evaluateProjectTypeGate, formatGateReasons } from '@/lib/project-type-gate';
import { loadEnterpriseGraph, nextNodeId } from '@/lib/ontology';
import { getProjectType, getRegistry } from '@/lib/registry';
import { buildStageSnapshots, type StageSnapshot } from '@/lib/stages';

const ClientProfileSchema = z
  .object({
    client: z.string().optional(),
    industry: z.string().optional(),
    revenue: z.string().optional(),
    employees: z.string().optional(),
    systems: z.string().optional(),
    dataStatus: z.string().optional(),
    painPoints: z.string().optional(),
    goals: z.string().optional(),
    constraints: z.string().optional(),
  })
  .passthrough();

export const CreateProjectSchema = z.object({
  typeId: z.string().min(1),
  name: z.string().trim().min(1).max(120),
  clientProfile: ClientProfileSchema.default({}),
  /** 关联的企业转型图（企业本体实例），关联后对话注入企业上下文 */
  enterpriseId: z.string().min(1).optional(),
  /** 新建向导的裁剪：{ stageKey, skipped, reason? } */
  stagePlan: z.array(z.object({ stageKey: z.string(), skipped: z.boolean().optional(), reason: z.string().optional() })).optional(),
});

export type CreateProjectInput = z.infer<typeof CreateProjectSchema>;
type StagePlan = NonNullable<CreateProjectInput['stagePlan']>;

/** 按快照生成 ProjectStage 行；可选阶段按裁剪计划跳过 */
export function stageRowsFromSnapshots(snapshots: StageSnapshot[], plan: StagePlan = []): Prisma.ProjectStageCreateWithoutProjectInput[] {
  const skipped = new Map(plan.filter((p) => p.skipped).map((p) => [p.stageKey, p.reason?.trim() || '创建时裁剪']));
  return snapshots.map((s) => ({
    stageKey: s.stageKey,
    position: s.position,
    required: s.required,
    status: !s.required && skipped.has(s.stageKey) ? 'skipped' : 'pending',
    activities: s.activities as unknown as Prisma.InputJsonValue,
    gates: s.gates as unknown as Prisma.InputJsonValue,
    expectedDeliverables: s.expectedDeliverables,
    tailoringReason: !s.required && skipped.has(s.stageKey) ? skipped.get(s.stageKey)! : null,
  }));
}

/** 创建项目 + 阶段快照 + 创建者 owner 成员；tenantId 从创建者继承 */
export async function createProjectWithStages(tx: Prisma.TransactionClient, input: CreateProjectInput, userId: string, tenantId?: string | null) {
  const { registry } = await getRegistry();
  const type = getProjectType(registry, input.typeId);
  const snapshots = buildStageSnapshots(registry, type);
  const invalid = (input.stagePlan ?? []).filter((p) => !snapshots.some((s) => s.stageKey === p.stageKey)).map((p) => p.stageKey);
  if (invalid.length) throw new ApiError(422, 'STAGE_UNKNOWN', `阶段不存在：${invalid.join('、')}`);
  // 硬门禁：模板活动的 hint Skill 评测未全部通过时不能启动新项目（阈值与发布门禁一致，/admin/settings 可调）
  const gate = await evaluateProjectTypeGate(registry, type);
  if (!gate.ok) throw new ApiError(422, 'PROJECT_TYPE_GATE_FAILED', formatGateReasons(type.name, gate.reasons));
  if (input.enterpriseId && !(await tx.enterprise.findUnique({ where: { id: input.enterpriseId }, select: { id: true } }))) {
    throw new ApiError(422, 'ENTERPRISE_UNKNOWN', '关联的企业不存在');
  }

  const project = await tx.project.create({
    data: {
      name: input.name,
      typeId: type.id,
      typeName: type.name,
      lifecycleVersion: type.lifecycle_template_id.version,
      clientProfile: input.clientProfile as Prisma.InputJsonValue,
      enterpriseId: input.enterpriseId,
      tenantId: tenantId ?? null,
      createdById: userId,
      members: { create: { userId, role: 'owner' } },
      stages: { create: stageRowsFromSnapshots(snapshots, input.stagePlan) },
    },
    include: { stages: { orderBy: { position: 'asc' } } },
  });
  const engagementNodeId = await syncProjectEngagement(tx, project);
  return engagementNodeId ? tx.project.update({ where: { id: project.id }, data: { engagementNodeId }, include: { stages: { orderBy: { position: 'asc' } } } }) : project;
}

type Tx = Prisma.TransactionClient;

/** 同步咨询项目节点所需的项目字段 */
export interface EngagementSyncSource {
  id: string;
  name: string;
  typeName: string;
  enterpriseId: string | null;
  engagementNodeId: string | null;
}

/** 自动创建的咨询项目节点带 platformProjectId，据此区分「自动同步」与「手工绑定」的节点 */
function isAutoNode(node: { attrs: Prisma.JsonValue }, projectId: string): boolean {
  return (node.attrs as Record<string, unknown> | null)?.platformProjectId === projectId;
}

/** 在企业图中为项目创建咨询项目节点（engagement） */
async function createEngagementNode(tx: Tx, project: EngagementSyncSource): Promise<string> {
  const enterpriseId = project.enterpriseId!;
  const { graph } = await loadEnterpriseGraph(enterpriseId);
  const node = await tx.ontologyNode.create({
    data: {
      id: nextNodeId(graph, enterpriseId, 'engagement'),
      type: 'engagement',
      name: project.name,
      status: 'confirmed',
      enterpriseId,
      attrs: { year: new Date().getFullYear(), projectType: project.typeName, platformProjectId: project.id },
    },
  });
  return node.id;
}

/** 释放节点：自动创建的连同其边一起删除并清掉互动诊断上的引用；手工绑定的只解除关联、保留节点 */
export async function releaseEngagementNode(tx: Tx, project: EngagementSyncSource): Promise<void> {
  const nodeId = project.engagementNodeId;
  if (!nodeId) return;
  const node = await tx.ontologyNode.findUnique({ where: { id: nodeId } });
  if (!node || !isAutoNode(node, project.id)) return;
  await tx.ontologyEngagement.updateMany({ where: { nodeId }, data: { nodeId: null } });
  await tx.ontologyNode.delete({ where: { id: nodeId } });
}

/**
 * 项目 ↔ 咨询项目节点自动同步（在项目按新值写库后调用），返回应写回项目的节点 id：
 * 关联企业但还没有节点 → 创建；改名 → 同步自动创建的节点；换企业 → 释放旧节点后在新企业创建；解除企业 → 释放节点
 */
export async function syncProjectEngagement(tx: Tx, project: EngagementSyncSource): Promise<string | null> {
  if (!project.enterpriseId) {
    await releaseEngagementNode(tx, project);
    return null;
  }
  const node = project.engagementNodeId ? await tx.ontologyNode.findUnique({ where: { id: project.engagementNodeId } }) : null;
  if (node && node.enterpriseId === project.enterpriseId) {
    if (isAutoNode(node, project.id) && node.name !== project.name) await tx.ontologyNode.update({ where: { id: node.id }, data: { name: project.name } });
    return node.id;
  }
  await releaseEngagementNode(tx, project);
  return createEngagementNode(tx, project);
}

// API 输出结构（隐藏内部字段，补充展示用名称）
import type { Artifact, Assessment, Evidence, Project, ProjectStage, Task } from '@digintel/db';
import type { Registry } from '@digintel/core';
import type { QualityIssue } from '@/lib/quality';

export function serializeProject(p: Project, extra: { enterpriseName?: string | null; engagementNodeName?: string | null; maturity?: { dimensions: string[]; levelNames: string[] } | null } = {}) {
  return {
    id: p.id,
    name: p.name,
    typeId: p.typeId,
    typeName: p.typeName,
    lifecycleVersion: p.lifecycleVersion,
    status: p.status,
    currentStageKey: p.currentStageKey,
    clientProfile: p.clientProfile,
    handoffs: p.handoffs,
    enterpriseId: p.enterpriseId,
    enterpriseName: extra.enterpriseName ?? null,
    /** 对应本体中的咨询项目节点名称（engagement），未同步时为 null */
    engagementNodeName: extra.engagementNodeName ?? null,
    /** 关联企业的成熟度模型（评估维度与等级名称），未关联为 null */
    maturity: extra.maturity ?? null,
    /** 对应本体中的咨询项目节点 id（engagement），未关联企业时为 null */
    engagementNodeId: p.engagementNodeId,
    createdById: p.createdById,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export function serializeStage(s: ProjectStage, registry?: Registry) {
  return {
    id: s.id,
    stageKey: s.stageKey,
    name: registry?.stageDefinitions.get(s.stageKey)?.name ?? s.stageKey,
    purpose: registry?.stageDefinitions.get(s.stageKey)?.purpose ?? '',
    position: s.position,
    required: s.required,
    status: s.status,
    activities: s.activities,
    gates: s.gates,
    expectedDeliverables: s.expectedDeliverables,
    tailoringReason: s.tailoringReason,
    startedAt: s.startedAt,
    doneAt: s.doneAt,
  };
}

export function serializeTask(t: Task & { assignee?: { name: string } | null }) {
  return {
    id: t.id,
    projectId: t.projectId,
    stageId: t.stageId,
    title: t.title,
    assigneeId: t.assigneeId,
    assigneeName: t.assignee?.name ?? null,
    dueAt: t.dueAt,
    status: t.status,
    artifactId: t.artifactId,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

type ArtifactWithReview = Artifact & { reviewer?: { name: string } | null; _count?: { comments: number } };

export function serializeArtifact(a: ArtifactWithReview) {
  return {
    id: a.id,
    projectId: a.projectId,
    stageId: a.stageId,
    title: a.title,
    kind: a.kind,
    version: a.version,
    createdAt: a.createdAt,
    /** draft | in_review | approved | rejected */
    status: a.status,
    reviewedAt: a.reviewedAt,
    reviewerName: a.reviewer?.name ?? null,
    reviewComment: a.reviewComment,
    commentCount: a._count?.comments ?? 0,
    /** 生成时的质量检查结果（QualityIssue[]） */
    quality: (a.quality as QualityIssue[] | null) ?? null,
    /** 绑定的本体交付物节点 id */
    deliverableId: a.deliverableId ?? null,
    /** 创建者用户 id（页面据此判断是否显示「删除」） */
    createdById: a.createdById,
  };
}

export function serializeAssessment(a: Assessment & { evidence: Evidence[] }) {
  return {
    id: a.id,
    dimension: a.dimension,
    score: a.score,
    level: a.level,
    note: a.note,
    status: a.status,
    revisionReason: a.revisionReason,
    stageKey: a.stageKey,
    outcomes: a.outcomes,
    updatedAt: a.updatedAt,
    evidence: a.evidence.map((e) => ({ id: e.id, kind: e.kind, ref: e.ref, snippet: e.snippet })),
  };
}

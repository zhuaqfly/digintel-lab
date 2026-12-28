// 咨询项目成熟度基线：调研阶段完成时把当时的评估结论快照记为基线（咨询项目节点 attrs.maturityBaseline），
// 落地后从对话复评得到现状（attrs.maturityCurrent，含每维相对基线的变化），两者按维度对比成熟度变化
import { prisma, type Prisma } from '@digintel/db';
import { toJson } from '@/lib/api';

type Tx = Prisma.TransactionClient | typeof prisma;

/** 调研阶段的 key：该阶段完成时记录成熟度基线 */
export const BASELINE_STAGE_KEY = 'investigate';

export interface MaturityRow {
  dimension: string;
  score: number;
  level: string;
}
export interface MaturitySnapshot {
  capturedAt: string;
  stageKey?: string;
  rows: MaturityRow[];
  /** 各维度均分（保留两位小数） */
  average: number;
}
export interface MaturityCurrent extends MaturitySnapshot {
  /** 综合均分相对基线的变化 */
  delta: number;
  rows: (MaturityRow & { baseline?: number; delta?: number })[];
}
export interface MaturityComparison {
  baseline: MaturitySnapshot | null;
  current: MaturityCurrent | null;
}

const average = (rows: MaturityRow[]) => (rows.length ? Math.round((rows.reduce((s, r) => s + r.score, 0) / rows.length) * 100) / 100 : 0);
const attr = (n: { attrs?: unknown }, key: string) => (n.attrs as Record<string, unknown> | null | undefined)?.[key];
const round2 = (n: number) => Math.round(n * 100) / 100;

export function snapshotRows(rows: MaturityRow[], stageKey?: string): MaturitySnapshot {
  return { capturedAt: new Date().toISOString(), ...(stageKey ? { stageKey } : {}), rows: rows.map((r) => ({ dimension: r.dimension, score: r.score, level: r.level })), average: average(rows) };
}

/** 复评快照：按基线维度逐项计算变化（基线没有的维度不记变化） */
export function currentRows(rows: MaturityRow[], baseline: MaturitySnapshot | null): MaturityCurrent {
  const base = new Map((baseline?.rows ?? []).map((r) => [r.dimension, r.score]));
  const withDelta = rows.map((r) => {
    const b = base.get(r.dimension);
    return b === undefined ? { ...r } : { ...r, baseline: b, delta: round2(r.score - b) };
  });
  const avg = average(rows);
  return { ...snapshotRows(rows), rows: withDelta, delta: baseline ? round2(avg - baseline.average) : 0 };
}

/** 记录基线：调研阶段完成时调用；已有基线或尚无评估结论时不覆盖（返回 null） */
export async function captureMaturityBaseline(tx: Tx, project: { id: string; engagementNodeId: string | null }, stageKey = BASELINE_STAGE_KEY): Promise<MaturitySnapshot | null> {
  if (!project.engagementNodeId) return null;
  const node = await tx.ontologyNode.findUnique({ where: { id: project.engagementNodeId } });
  if (!node || attr(node, 'maturityBaseline')) return null;
  const rows = await tx.assessment.findMany({ where: { projectId: project.id }, select: { dimension: true, score: true, level: true }, orderBy: { dimension: 'asc' } });
  if (!rows.length) return null;
  const snapshot = snapshotRows(rows, stageKey);
  await tx.ontologyNode.update({ where: { id: node.id }, data: { attrs: toJson({ ...((node.attrs as Record<string, unknown> | null) ?? {}), maturityBaseline: snapshot }) } });
  return snapshot;
}

/** 写入复评结果到咨询项目节点 */
export async function saveMaturityCurrent(tx: Tx, engagementNodeId: string, current: MaturityCurrent): Promise<void> {
  const node = await tx.ontologyNode.findUniqueOrThrow({ where: { id: engagementNodeId } });
  await tx.ontologyNode.update({ where: { id: node.id }, data: { attrs: toJson({ ...((node.attrs as Record<string, unknown> | null) ?? {}), maturityCurrent: current }) } });
}

/** 从咨询项目节点属性读取基线与复评结果 */
export function readMaturityComparison(attrs: unknown): MaturityComparison {
  const a = (attrs as Record<string, unknown> | null | undefined) ?? {};
  const pick = (v: unknown) => (v && typeof v === 'object' && Array.isArray((v as MaturitySnapshot).rows) ? (v as MaturitySnapshot) : null);
  return { baseline: pick(a.maturityBaseline), current: pick(a.maturityCurrent) as MaturityCurrent | null };
}

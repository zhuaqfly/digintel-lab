// 质量中心：checker 与生命周期 YAML 的 gates[].checker 一一对应
// 两层：纯函数 checker（便于单测）+ runQualityChecks（事务内装载数据后执行）
import type { Gate } from '@digintel/core';
import type { Prisma } from '@digintel/db';
import { safeParseDeliverableIR, type IRSection } from '@digintel/ir';

export type IssueSeverity = 'block' | 'warn';

export interface QualityIssue {
  /** checker 名（与 YAML gates[].checker 一致） */
  code: string;
  severity: IssueSeverity;
  message: string;
  /** 关联对象 id（评估 / 交付物） */
  ref?: string;
}

export const CHECKER_NAMES = ['evidence-completeness', 'assessment-consistency', 'number-alignment', 'deliverable-lint', 'coverage-matrix', 'human-confirm'] as const;
export type CheckerName = (typeof CHECKER_NAMES)[number];

/** 未经门禁触发（如生成交付物时）的默认严重级别；经门禁触发时以门禁配置为准 */
const DEFAULT_SEVERITY: Record<CheckerName, IssueSeverity> = {
  'evidence-completeness': 'block',
  'assessment-consistency': 'block',
  'number-alignment': 'warn',
  'deliverable-lint': 'block',
  'coverage-matrix': 'block',
  'human-confirm': 'block',
};

export interface AssessmentLite {
  id: string;
  dimension: string;
  score: number;
  evidenceCount: number;
}

export interface ArtifactLite {
  id: string;
  title: string;
  content: string;
  ir: unknown;
  status: string;
}

/** checker 所需数据（由 runQualityChecks 从事务中装载） */
export interface QualityData {
  assessments: AssessmentLite[];
  artifacts: ArtifactLite[];
  expectedDeliverables: string[];
}

type Tx = Pick<Prisma.TransactionClient, 'assessment' | 'artifact'>;

function mkIssue(code: CheckerName, message: string, ref?: string): QualityIssue {
  const issue: QualityIssue = { code, severity: DEFAULT_SEVERITY[code], message };
  if (ref) issue.ref = ref;
  return issue;
}

function flatten(sections: IRSection[]): IRSection[] {
  return sections.flatMap((s) => [s, ...flatten(s.sections)]);
}

// ─── evidence-completeness ───────────────────────────────────────────────

/** 每条评估至少 1 条证据；每份交付物至少 1 条参考资料（IR sources 非空） */
export function checkEvidenceCompleteness(data: QualityData): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const a of data.assessments) {
    if (a.evidenceCount === 0) issues.push(mkIssue('evidence-completeness', `评估维度「${a.dimension}」没有证据支撑`, a.id));
  }
  for (const art of data.artifacts) {
    const parsed = safeParseDeliverableIR(art.ir);
    if (!parsed.ok || parsed.ir.sources.length === 0) {
      issues.push(mkIssue('evidence-completeness', `交付物「${art.title}」没有参考资料`, art.id));
    }
  }
  return issues;
}

// ─── assessment-consistency ──────────────────────────────────────────────

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 在文本中抽取某维度的评分（1–5）：支持「维度：3 分」「维度 … 3 分」与表格「| 维度 | 3 |」 */
export function extractDimensionScores(text: string, dimension: string): number[] {
  const name = escapeRegExp(dimension.trim());
  const num = '(\\d(?:\\.\\d)?)';
  const patterns = [
    new RegExp(`${name}\\s*(?:得分|评分|分数)?\\s*[：:]\\s*${num}\\s*分`, 'g'),
    new RegExp(`${name}[^\\n|]{0,8}?${num}\\s*分`, 'g'),
    new RegExp(`\\|\\s*${name}\\s*\\|\\s*${num}\\s*(?:分)?\\s*\\|`, 'g'),
  ];
  const found = new Set<number>();
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const v = Number(m[1]);
      if (v >= 1 && v <= 5) found.add(v);
    }
  }
  return [...found];
}

/** 交付物正文中的维度评分须与评估结论（Assessment.score）一致 */
export function checkAssessmentConsistency(data: QualityData): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const art of data.artifacts) {
    for (const a of data.assessments) {
      const scores = extractDimensionScores(art.content, a.dimension);
      const expected = Number(a.score);
      const wrong = scores.filter((s) => s !== expected);
      if (wrong.length) {
        issues.push(mkIssue('assessment-consistency', `交付物「${art.title}」中维度「${a.dimension}」评分为 ${wrong.join(' / ')} 分，评估结论为 ${expected} 分`, art.id));
      }
    }
  }
  return issues;
}

// ─── number-alignment ────────────────────────────────────────────────────

/** 抽取「标签：数值」指标（中英文冒号均可），返回 标签 → 数值集合 */
export function extractMetrics(text: string): Map<string, Set<string>> {
  const metrics = new Map<string, Set<string>>();
  const re = /([^\s|：:，,。；;\n]{2,20})\s*[：:]\s*([+-]?\d+(?:\.\d+)?)/g;
  for (const m of text.matchAll(re)) {
    const label = m[1].trim();
    const value = String(Number(m[2]));
    const set = metrics.get(label) ?? new Set<string>();
    set.add(value);
    metrics.set(label, set);
  }
  return metrics;
}

/** 同一指标标签在文中的数值须一致 */
export function checkNumberAlignment(data: QualityData): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const art of data.artifacts) {
    for (const [label, values] of extractMetrics(art.content)) {
      if (values.size > 1) {
        issues.push(mkIssue('number-alignment', `交付物「${art.title}」中指标「${label}」数值不一致：${[...values].join(' vs ')}`, art.id));
      }
    }
  }
  return issues;
}

// ─── deliverable-lint ────────────────────────────────────────────────────

const PLACEHOLDER_TOKEN_RE = /TODO|TBD|待补充|待完善|待定|XXX/g;
/** 整行仅为占位词（允许 Markdown 标记与分隔符），避免把正文中的"待补充的资料"等正常表述误判为占位 */
const PLACEHOLDER_LINE_RE = /^\s*(?:[#>*+-]|\d+[.、)])*\s*(?:(?:TODO|TBD|待补充|待完善|待定|XXX)[\s、,，/|]*)+$/i;
/** 以「占位词：」开头的标签行，如 "待补充："、"TODO: 实现xxx" */
const PLACEHOLDER_LABEL_RE = /^\s*(?:[#>*+-]|\d+[.、)])*\s*(?:TODO|TBD|待补充|待完善|待定)\s*[：:]/i;

/** 标题层级不跳级：文档标题视为 H1，当前标题深度比上一个标题多 2 级以上即跳级 */
export function findHeadingJumps(markdown: string): { heading: string; from: number; to: number }[] {
  const jumps: { heading: string; from: number; to: number }[] = [];
  let prev = 1;
  for (const line of markdown.split('\n')) {
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    const level = m[1].length;
    if (level > prev + 1) jumps.push({ heading: m[2], from: prev, to: level });
    prev = level;
  }
  return jumps;
}

/** 结构化 IR 的章节非空、表格行列对齐，正文 Markdown 无标题跳级与占位内容 */
export function checkDeliverableLint(data: QualityData): QualityIssue[] {
  const issues: QualityIssue[] = [];
  if (data.artifacts.length === 0) {
    issues.push(mkIssue('deliverable-lint', '尚无交付物，无法通过质量检查'));
    return issues;
  }
  for (const art of data.artifacts) {
    const parsed = safeParseDeliverableIR(art.ir);
    if (!parsed.ok) {
      issues.push(mkIssue('deliverable-lint', `交付物「${art.title}」的结构化 IR 无效：${parsed.error}`, art.id));
    } else {
      for (const section of flatten(parsed.ir.sections)) {
        const empty = section.paragraphs.length + section.bullets.length + section.tables.length + section.sections.length === 0;
        if (empty) issues.push(mkIssue('deliverable-lint', `交付物「${art.title}」章节「${section.heading}」没有内容`, art.id));
        section.tables.forEach((table, t) => {
          table.rows.forEach((row, r) => {
            if (row.length !== table.headers.length) {
              issues.push(
                mkIssue('deliverable-lint', `交付物「${art.title}」章节「${section.heading}」第 ${t + 1} 个表格第 ${r + 1} 行有 ${row.length} 列，表头为 ${table.headers.length} 列`, art.id),
              );
            }
          });
        });
      }
    }
    for (const j of findHeadingJumps(art.content)) {
      issues.push(mkIssue('deliverable-lint', `交付物「${art.title}」标题「${j.heading}」层级跳级（H${j.from} → H${j.to}）`, art.id));
    }
    const placeholders = new Set<string>();
    for (const line of art.content.split(/\r?\n/)) {
      if (!PLACEHOLDER_LINE_RE.test(line) && !PLACEHOLDER_LABEL_RE.test(line)) continue;
      for (const m of line.matchAll(PLACEHOLDER_TOKEN_RE)) placeholders.add(m[0]);
    }
    if (placeholders.size) issues.push(mkIssue('deliverable-lint', `交付物「${art.title}」存在占位内容：${[...placeholders].join('、')}`, art.id));
  }
  return issues;
}

// ─── coverage-matrix ─────────────────────────────────────────────────────

/** 阶段预期交付物都应有标题匹配的交付物 */
export function checkCoverageMatrix(data: QualityData): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const expected of data.expectedDeliverables) {
    const covered = data.artifacts.some((a) => a.title.includes(expected) || expected.includes(a.title));
    if (!covered) issues.push(mkIssue('coverage-matrix', `缺少预期交付物：${expected}`));
  }
  return issues;
}

// ─── human-confirm ───────────────────────────────────────────────────────

/** 经理在完成阶段时传 confirm: true，或阶段内已有已审批交付物，视为已确认 */
export function checkHumanConfirm(rule: string, confirmed: boolean): QualityIssue[] {
  return confirmed ? [] : [mkIssue('human-confirm', `需人工确认：${rule}`)];
}

// ─── 编排 ────────────────────────────────────────────────────────────────

/** 按门禁执行 checker：严重级别以门禁配置为准；未知检查器不做自动检查 */
export function runGateChecks(gates: Gate[], data: QualityData, confirm = false): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const gate of gates) {
    let found: QualityIssue[] = [];
    switch (gate.checker) {
      case 'evidence-completeness':
        found = checkEvidenceCompleteness(data);
        break;
      case 'assessment-consistency':
        found = checkAssessmentConsistency(data);
        break;
      case 'number-alignment':
        found = checkNumberAlignment(data);
        break;
      case 'deliverable-lint':
        found = checkDeliverableLint(data);
        break;
      case 'coverage-matrix':
        found = checkCoverageMatrix(data);
        break;
      case 'human-confirm':
        found = checkHumanConfirm(gate.rule, confirm || data.artifacts.some((a) => a.status === 'approved'));
        break;
      default:
        found = [];
    }
    issues.push(...found.map((i) => ({ ...i, severity: gate.severity })));
  }
  return issues;
}

/** 交付物级检查：lint / 数字 / 证据（生成交付物时执行，结果写入 Artifact.quality） */
export function runArtifactChecks(artifact: ArtifactLite, assessments: AssessmentLite[]): QualityIssue[] {
  const data: QualityData = { assessments, artifacts: [artifact], expectedDeliverables: [] };
  return [...checkDeliverableLint(data), ...checkNumberAlignment(data), ...checkEvidenceCompleteness(data)];
}

export interface QualityRunInput {
  project: { id: string };
  /** 阶段门禁检查：按阶段 gates 执行；与 artifact 二选一 */
  stage?: { id: string; gates: unknown; expectedDeliverables: string[] } | null;
  /** 交付物检查：lint / 数字 / 证据 */
  artifact?: ArtifactLite | null;
  tx: Tx;
  /** 经理人工确认（满足 human-confirm 门禁） */
  confirm?: boolean;
}

async function loadAssessments(tx: Tx, projectId: string): Promise<AssessmentLite[]> {
  const rows = await tx.assessment.findMany({
    where: { projectId },
    select: { id: true, dimension: true, score: true, _count: { select: { evidence: true } } },
  });
  return rows.map((r) => ({ id: r.id, dimension: r.dimension, score: r.score, evidenceCount: r._count.evidence }));
}

async function loadArtifacts(tx: Tx, projectId: string, stageId: string): Promise<ArtifactLite[]> {
  return tx.artifact.findMany({ where: { projectId, stageId }, select: { id: true, title: true, content: true, ir: true, status: true } });
}

/** 质量检查入口：在事务内装载评估 / 交付物并执行对应 checker */
export async function runQualityChecks(input: QualityRunInput): Promise<QualityIssue[]> {
  if (input.artifact) {
    const assessments = await loadAssessments(input.tx, input.project.id);
    return runArtifactChecks(input.artifact, assessments);
  }
  if (!input.stage) throw new Error('runQualityChecks 需要 stage 或 artifact');
  const gates = (input.stage.gates ?? []) as Gate[];
  const [assessments, artifacts] = await Promise.all([loadAssessments(input.tx, input.project.id), loadArtifacts(input.tx, input.project.id, input.stage.id)]);
  return runGateChecks(gates, { assessments, artifacts, expectedDeliverables: input.stage.expectedDeliverables }, input.confirm);
}

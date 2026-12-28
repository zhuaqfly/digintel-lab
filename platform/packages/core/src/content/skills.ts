// Skill 目录扫描：skills/<group>/<slug>/SKILL.md（兼容 skills/<slug>/SKILL.md）
import path from 'node:path';
import { listDirs, parseFrontmatter, readTextFile, toPosix } from './frontmatter.js';
import type { LegacyMap } from './legacy-map.js';

export interface SkillMeta {
  /** 目录 slug，作为 Skill 的全局唯一 id */
  id: string;
  name: string;
  version: string;
  description: string;
  /** 相对 skills/ 的目录：'1-diagnosis/maturity-assessment' */
  rel: string;
  /** 旧目录分组（'_shared' 或无分组时为 ''） */
  group: string;
  /** 新专业域 id；跨域通用为 null */
  domain: string | null;
  /** 平台内部工具（能力编写 / 评审等元工具）：不参与项目交付，不出现在评测覆盖率分母 */
  internal: boolean;
  /** 适用元阶段 key；空数组表示全阶段 */
  stages: string[];
  /** frontmatter inputs：名称 / 是否必需 / 说明 */
  inputs: SkillIo[];
  /** frontmatter outputs：名称 / 格式 / 说明 */
  outputs: SkillIo[];
  /** SKILL.md 正文（不含 frontmatter） */
  body: string;
  /** SKILL.md 绝对路径 */
  path: string;
}

export interface SkillIo {
  name: string;
  required?: boolean;
  format?: string;
  description?: string;
}

function ioList(v: unknown): SkillIo[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    if (!x || typeof x !== 'object') return [];
    const o = x as Record<string, unknown>;
    const name = str(o['name']);
    if (!name) return [];
    return [{ name, required: o['required'] === true, format: str(o['format']) || undefined, description: str(o['description']) || undefined }];
  });
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' || typeof v === 'number' ? String(v) : fallback;
}

function strList(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  if (typeof v === 'string') return v.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  return [];
}

interface RawSkill {
  id: string;
  group: string;
  rel: string;
  path: string;
  meta: Record<string, unknown>;
  body: string;
}

function readSkill(skillsDir: string, group: string, slug: string): RawSkill | null {
  const dir = path.join(skillsDir, group, slug);
  const file = path.join(dir, 'SKILL.md');
  let raw: string;
  try {
    raw = readTextFile(file);
  } catch {
    return null;
  }
  const { meta, body } = parseFrontmatter(raw);
  return { id: slug, group, rel: toPosix(path.join(group, slug)), path: file, meta, body };
}

function buildSkill(raw: RawSkill, legacy: LegacyMap): SkillMeta {
  const { meta } = raw;
  // 优先级：legacy-map skill_domains（按目录精确指定）> frontmatter domain（旧值映射 / 新域 id）> 分组默认
  const frontmatterDomain = str(meta['domain']);
  const fromFrontmatter = frontmatterDomain
    ? frontmatterDomain in legacy.domains
      ? legacy.domains[frontmatterDomain]
      : frontmatterDomain
    : null;
  const domain = legacy.skillDomains[raw.rel] ?? fromFrontmatter ?? legacy.groupDomains[raw.group] ?? null;
  const stages = meta['stages'] !== undefined ? strList(meta['stages']) : legacy.stageGroups[raw.group] ?? [];
  return {
    id: raw.id,
    name: str(meta['name'], raw.id),
    version: str(meta['version'], '0.0.0'),
    description: str(meta['description']),
    rel: raw.rel,
    group: raw.group,
    domain,
    internal: meta['internal'] === true || str(meta['internal']) === 'true',
    stages,
    inputs: ioList(meta['inputs']),
    outputs: ioList(meta['outputs']),
    body: raw.body,
    path: raw.path,
  };
}

/** 扫描 capabilities/skills，返回 id → SkillMeta（slug 重复时后者覆盖并记录到 warnings） */
export function loadSkills(capabilitiesDir: string, legacy: LegacyMap): { skills: Map<string, SkillMeta>; warnings: string[] } {
  const skillsDir = path.join(capabilitiesDir, 'skills');
  const skills = new Map<string, SkillMeta>();
  const warnings: string[] = [];
  const raws: RawSkill[] = [];

  for (const group of listDirs(skillsDir)) {
    const groupDir = path.join(skillsDir, group);
    const direct = readSkill(skillsDir, '', group);
    if (direct) {
      raws.push(direct);
      continue;
    }
    for (const slug of listDirs(groupDir)) {
      const s = readSkill(skillsDir, group, slug);
      if (s) raws.push(s);
    }
  }

  for (const raw of raws) {
    const skill = buildSkill(raw, legacy);
    if (skills.has(skill.id)) warnings.push(`Skill id 重复：${skill.id}（${skill.rel} 覆盖 ${skills.get(skill.id)!.rel}）`);
    skills.set(skill.id, skill);
  }
  return { skills, warnings };
}

/** 把活动 skill_hints（方法论能力名或 Skill id）解析为 Skill id；无对应返回 undefined */
export function resolveSkillHint(legacy: LegacyMap, hint: string, skills: Map<string, SkillMeta>): string | undefined {
  if (skills.has(hint)) return hint;
  const alias = legacy.skillAliases[hint];
  if (!alias) return undefined;
  const slug = alias.split('/').pop()!;
  return skills.has(slug) ? slug : undefined;
}

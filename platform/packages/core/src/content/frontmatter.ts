// 内容目录：Skill / Agent 的扫描与元数据解析（frontmatter → 结构化元数据 + 正文）
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

export interface Frontmatter {
  meta: Record<string, unknown>;
  body: string;
}

/** 解析 `---` 包裹的 YAML frontmatter；无 frontmatter 或解析失败时整体视为正文 */
export function parseFrontmatter(raw: string): Frontmatter {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: raw };
  try {
    const meta = YAML.parse(m[1] ?? '') ?? {};
    return { meta: typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>) : {}, body: m[2] ?? '' };
  } catch {
    return { meta: {}, body: raw };
  }
}

export function readTextFile(file: string): string {
  return readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

/** 列出 dir 下的直接子目录名（忽略隐藏项与文件）；目录不存在时返回空数组 */
export function listDirs(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries
    .filter((n) => !n.startsWith('.'))
    .filter((n) => statSync(path.join(dir, n)).isDirectory())
    .sort();
}

export function existsFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

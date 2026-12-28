// Agent 目录扫描：agents/<id>/AGENT.md + agents/registry.yaml（声明 kind 与归属）
import path from 'node:path';
import YAML from 'yaml';
import { existsFile, listDirs, parseFrontmatter, readTextFile } from './frontmatter.js';

export type AgentKind = 'process' | 'domain';

export interface AgentMeta {
  /** 目录名 */
  id: string;
  name: string;
  version: string;
  description: string;
  kind: AgentKind;
  /** kind=domain 时归属的专业域 id */
  domainId: string | null;
  /** AGENT.md available_skills 中声明的 Skill（按旧 domain 分组扁平化） */
  availableSkills: string[];
  /** AGENT.md 正文（不含 frontmatter） */
  body: string;
  path: string;
  /** 是否在 agents/registry.yaml 中登记 */
  registered: boolean;
}

export interface AgentRegistryFile {
  version: string;
  agents: Record<string, { name?: string; kind?: string; domain_id?: string; description?: string }>;
}

export function loadAgentRegistry(capabilitiesDir: string): AgentRegistryFile {
  const file = path.join(capabilitiesDir, 'agents', 'registry.yaml');
  if (!existsFile(file)) return { version: '0', agents: {} };
  const doc = (YAML.parse(readTextFile(file)) ?? {}) as Partial<AgentRegistryFile>;
  return { version: String(doc.version ?? '0'), agents: doc.agents ?? {} };
}

function collectAvailableSkills(meta: Record<string, unknown>): string[] {
  const out: string[] = [];
  const list = meta['available_skills'];
  if (!Array.isArray(list)) return out;
  for (const group of list) {
    if (group && typeof group === 'object') {
      const skills = (group as { skills?: unknown }).skills;
      if (Array.isArray(skills)) {
        for (const s of skills) {
          if (typeof s === 'string') out.push(s);
          else if (s && typeof s === 'object') out.push(...Object.keys(s as Record<string, unknown>));
        }
      } else if (skills && typeof skills === 'object') {
        out.push(...Object.keys(skills as Record<string, unknown>));
      }
    }
  }
  return out;
}

export function loadAgents(capabilitiesDir: string): Map<string, AgentMeta> {
  const agentsDir = path.join(capabilitiesDir, 'agents');
  const registry = loadAgentRegistry(capabilitiesDir);
  const agents = new Map<string, AgentMeta>();
  for (const id of listDirs(agentsDir)) {
    const file = path.join(agentsDir, id, 'AGENT.md');
    if (!existsFile(file)) continue;
    const { meta, body } = parseFrontmatter(readTextFile(file));
    const entry = registry.agents[id];
    const kind: AgentKind = entry?.kind === 'domain' ? 'domain' : entry?.kind === 'process' ? 'process' : 'domain';
    agents.set(id, {
      id,
      name: entry?.name ?? (typeof meta['name'] === 'string' ? meta['name'] : id),
      version: typeof meta['version'] === 'string' ? meta['version'] : '0.0.0',
      description: entry?.description ?? (typeof meta['description'] === 'string' ? meta['description'] : ''),
      kind,
      domainId: kind === 'domain' ? (entry?.domain_id ?? null) : null,
      availableSkills: collectAvailableSkills(meta),
      body,
      path: file,
      registered: Boolean(entry),
    });
  }
  return agents;
}

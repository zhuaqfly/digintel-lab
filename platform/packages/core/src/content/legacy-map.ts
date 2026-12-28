// legacy-map.yaml 的类型与加载
import path from 'node:path';
import YAML from 'yaml';
import { existsFile, readTextFile } from './frontmatter.js';

export interface LegacyMap {
  stageGroups: Record<string, string[]>;
  domains: Record<string, string | null>;
  groupDomains: Record<string, string | null>;
  skillDomains: Record<string, string>;
  skillAliases: Record<string, string>;
  processAgents: Record<string, string>;
}

type Raw = Record<string, Record<string, unknown> | undefined>;

function strRecord(obj: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) if (typeof v === 'string') out[k] = v;
  }
  return out;
}

function nullableStrRecord(obj: unknown): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) out[k] = typeof v === 'string' ? v : null;
  }
  return out;
}

export function parseLegacyMap(raw: unknown): LegacyMap {
  const doc = (raw ?? {}) as Raw;
  const stageGroups: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(doc.stage_groups ?? {})) {
    stageGroups[k] = Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  }
  return {
    stageGroups,
    domains: nullableStrRecord(doc.domains),
    groupDomains: nullableStrRecord(doc.group_domains),
    skillDomains: strRecord(doc.skill_domains),
    skillAliases: strRecord(doc.skill_aliases),
    processAgents: strRecord(doc.process_agents),
  };
}

export function loadLegacyMap(capabilitiesDir: string): LegacyMap {
  const file = path.join(capabilitiesDir, 'legacy-map.yaml');
  if (!existsFile(file)) {
    return { stageGroups: {}, domains: {}, groupDomains: {}, skillDomains: {}, skillAliases: {}, processAgents: {} };
  }
  return parseLegacyMap(YAML.parse(readTextFile(file)));
}

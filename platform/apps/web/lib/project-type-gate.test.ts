import { describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import type { ContentCatalog, SkillMeta } from '@digintel/core';

// 纯函数测试：同文件内的 loadGateContext 依赖数据库，由冒烟覆盖
vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));
// evaluateProjectTypeGate 用真实能力目录（platform/capabilities）取阶段快照
process.env.DIGINTEL_CAPABILITIES_DIR = fileURLToPath(new URL('../../../capabilities/', import.meta.url));

import type { EvalBrief } from '@/lib/capability-catalog';
import { evaluateProjectTypeGate, checkHintSkillGate, formatGateReasons } from '@/lib/project-type-gate';
import { getRegistry } from '@/lib/registry';
import type { StageSnapshot } from '@/lib/stages';

const skill = (id: string, version = '1.0.0'): SkillMeta =>
  ({ id, name: `${id}-名称`, version, description: '', rel: id, group: '', domain: null, internal: false, stages: [], inputs: [], outputs: [], body: '', path: '' }) as SkillMeta;

function catalog(skills: SkillMeta[]): ContentCatalog {
  return { skills: new Map(skills.map((s) => [s.id, s])), agents: new Map(), legacy: { stageGroups: {}, domains: {}, groupDomains: {}, skillDomains: {}, skillAliases: { 旧别名: 'x/renamed' }, processAgents: {} } } as unknown as ContentCatalog;
}

const snapshot = (activities: { name: string; hints: string[] }[]): StageSnapshot =>
  ({ stageKey: 'diagnosis', position: 0, required: true, activities: activities.map((a) => ({ key: a.name, name: a.name, process_agent: 'p', skill_hints: a.hints })), gates: [], expectedDeliverables: [] });

const config = { minScore: 3, maxFailed: 0 };
const evalOf = (passed: number, failed: number, avgScore: number, skillVersion: string | null = '1.0.0') => ({ id: `r-${passed}-${failed}-${avgScore}`, passed, failed, avgScore, skillVersion });

describe('checkHintSkillGate（项目类型模板硬门禁）', () => {
  it('全部 hint Skill 最近评测通过 → 放行', () => {
    const cat = catalog([skill('a'), skill('renamed')]);
    const evals = new Map([['a', evalOf(3, 0, 4.5)], ['renamed', evalOf(2, 0, 3.2)]]);
    expect(checkHintSkillGate([snapshot([{ name: '活动甲', hints: ['a'] }, { name: '活动乙', hints: ['旧别名'] }])], cat, evals, config)).toEqual({ ok: true, reasons: [], failures: [] });
  });

  it('无评测 / 版本不一致 / 有失败用例 / 均分不足 / 未找到 Skill → 逐条给出原因', () => {
    const cat = catalog([skill('none'), skill('stale', '2.0.0'), skill('failed'), skill('low')]);
    const evals = new Map([
      ['stale', evalOf(3, 0, 5, '1.0.0')],
      ['failed', evalOf(2, 1, 4)],
      ['low', evalOf(3, 0, 2.5)],
    ]);
    const r = checkHintSkillGate([snapshot([{ name: '活动', hints: ['none', 'stale', 'failed', 'low', 'ghost'] }])], cat, evals, config);
    expect(r.ok).toBe(false);
    expect(r.reasons).toHaveLength(5);
    expect(r.reasons[0]).toMatch(/^Skill「none-名称」（活动）：Skill「none」尚无评测记录/);
    expect(r.reasons[1]).toContain('评测版本不匹配：评测时为 1.0.0，待发布为 2.0.0');
    expect(r.reasons[2]).toContain('评测未通过用例 1 条');
    expect(r.reasons[3]).toContain('评测均分 2.50 低于门禁 3');
    expect(r.reasons[4]).toBe('阶段「diagnosis」活动「活动」的 Skill 提示「ghost」未找到对应 Skill');
    // failures 结构化：评测页据此汇总「阻断的项目类型」；未解析到 Skill 的项 skillId 为 null
    expect(r.failures.map((f) => f.skillId)).toEqual(['none', 'stale', 'failed', 'low', null]);
    expect(r.failures[0].hint).toBe('none');
    expect(r.failures[0].reason).toBe(r.reasons[0]);
  });

  it('同一 Skill 被多个活动引用只报一次；门禁阈值放宽后可通过', () => {
    const cat = catalog([skill('x')]);
    const evals = new Map([['x', evalOf(2, 1, 4)]]);
    const snaps = [snapshot([{ name: '甲', hints: ['x'] }]), snapshot([{ name: '乙', hints: ['x'] }])];
    expect(checkHintSkillGate(snaps, cat, evals, config).reasons).toHaveLength(1);
    expect(checkHintSkillGate(snaps, cat, evals, { minScore: 3, maxFailed: 1 })).toEqual({ ok: true, reasons: [], failures: [] });
  });

  it('formatGateReasons 汇总为面向用户的说明', () => {
    const msg = formatGateReasons('顶层规划', ['原因一', '原因二']);
    expect(msg).toBe('项目类型「顶层规划」的评测门禁未通过，暂不能启动项目，请先修复并通过评测或检索回归：原因一；原因二');
  });
});

describe('evaluateProjectTypeGate（知识检索回归门禁并入项目类型门禁）', () => {
  it('检索回归未通过 → 追加 skillId = null、hint = retrieval 的失败项；无用例时不追加', async () => {
    const { registry } = await getRegistry();
    const type = [...registry.projectTypes.values()].find((t) => t.status === 'active');
    if (!type) return;
    const base = { catalog: catalog([]), latestEvals: new Map<string, EvalBrief>(), config };
    const blocked = await evaluateProjectTypeGate(registry, type, { ...base, retrieval: { latest: null, caseCount: 7, fingerprint: '1a2b3c4d', corpusFingerprint: '9f8e7d6c' } });
    expect(blocked.ok).toBe(false);
    const last = blocked.failures[blocked.failures.length - 1];
    expect(last).toEqual({ skillId: null, hint: 'retrieval', reason: '知识检索回归尚无运行记录，请先在评测页运行检索回归（服务启动时也会自动运行）' });
    expect(blocked.reasons[blocked.reasons.length - 1]).toBe(last.reason);
    const noop = await evaluateProjectTypeGate(registry, type, { ...base, retrieval: { latest: null, caseCount: 0, fingerprint: '1a2b3c4d', corpusFingerprint: '9f8e7d6c' } });
    expect(noop.failures.some((f) => f.hint === 'retrieval')).toBe(false);
  });
});

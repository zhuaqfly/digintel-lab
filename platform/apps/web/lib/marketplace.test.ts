import { describe, expect, it, vi } from 'vitest';

// 纯函数测试：发布门禁 / 状态机 / 灰度分桶（数据库部分由冒烟覆盖）
vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));

import { ApiError } from '@/lib/api';
import { DEFAULT_GRAY_PERCENT, evaluateGate, evaluateRetrievalGate, hashString, inGray, nextReleaseStatus, RELEASE_STATUS as S } from './marketplace';
import { envDefaults, mergeSettings } from './settings';

const config = { minScore: 3, maxFailed: 0 };
const evalOk = (version = '1.0.0') => ({ id: 'e1', passed: 5, failed: 0, avgScore: 4.2, skillVersion: version });

describe('evaluateGate', () => {
  it('skill：评测达标且版本一致 → 通过', () => {
    expect(evaluateGate({ kind: 'skill', capabilityId: 'interview-guide', version: '1.0.0', latestEval: evalOk(), issues: [], config })).toEqual({ ok: true });
  });

  it('skill：无评测记录 → 不通过', () => {
    const r = evaluateGate({ kind: 'skill', capabilityId: 'interview-guide', version: '1.0.0', latestEval: null, issues: [], config });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/尚无评测记录/);
  });

  it('skill：存在失败用例或均分不足 → 不通过', () => {
    const failed = evaluateGate({ kind: 'skill', capabilityId: 'x', version: '1.0.0', latestEval: { ...evalOk(), failed: 1 }, issues: [], config });
    expect(failed.ok).toBe(false);
    expect(failed.reason).toMatch(/未通过/);
    const low = evaluateGate({ kind: 'skill', capabilityId: 'x', version: '1.0.0', latestEval: { ...evalOk(), avgScore: 2.5 }, issues: [], config });
    expect(low.ok).toBe(false);
    expect(low.reason).toMatch(/均分/);
  });

  it('skill：评测版本与待发布版本不一致 → 不通过', () => {
    const r = evaluateGate({ kind: 'skill', capabilityId: 'x', version: '1.1.0', latestEval: evalOk('1.0.0'), issues: [], config });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/版本不匹配/);
  });

  it('agent：以目录检查中与该 Agent 相关的问题为门禁', () => {
    const base = { kind: 'agent' as const, capabilityId: 'research-analyst', version: '0.0.0', latestEval: null };
    expect(evaluateGate({ ...base, issues: [{ code: 'SKILL_NOT_FOUND', file: 'domains/x.yaml', message: 'Skill「y」不存在' }], config })).toEqual({ ok: true });
    const r = evaluateGate({ ...base, issues: [{ code: 'AGENT_NOT_FOUND', file: 'agents/research-analyst/AGENT.md', message: 'x' }], config });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/research-analyst/);
  });
});

describe('evaluateRetrievalGate（知识检索回归门禁）', () => {
  /** 检索回归运行：均分 = 通过占比 × 5 */
  const run = (passed: number, failed: number) => ({ id: 'r1', passed, failed, avgScore: (passed / (passed + failed)) * 5, skillVersion: null });

  it('无用例 → 不设门禁；有用例但尚无运行记录 → 不通过', () => {
    expect(evaluateRetrievalGate({ latest: null, caseCount: 0 }, config)).toEqual({ ok: true });
    const r = evaluateRetrievalGate({ latest: null, caseCount: 7 }, config);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/尚无运行记录/);
  });

  it('用例数与最近一次运行不一致（增删用例后未重跑）→ 不通过', () => {
    const r = evaluateRetrievalGate({ latest: run(5, 0), caseCount: 7 }, config);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/用例已变更.*5 条.*7 条/);
  });

  it('失败数 / 均分按与 Skill 评测相同的阈值判定', () => {
    const failed = evaluateRetrievalGate({ latest: run(6, 1), caseCount: 7 }, config);
    expect(failed.ok).toBe(false);
    expect(failed.reason).toMatch(/未通过用例 1 条/);
    // 放宽失败数上限后，均分不足仍不通过（3/7 通过 ≈ 2.14）
    const low = evaluateRetrievalGate({ latest: run(3, 4), caseCount: 7 }, { minScore: 3, maxFailed: 4 });
    expect(low.ok).toBe(false);
    expect(low.reason).toMatch(/均分 2\.14 低于门禁 3/);
    expect(evaluateRetrievalGate({ latest: run(7, 0), caseCount: 7 }, config)).toEqual({ ok: true });
    expect(evaluateRetrievalGate({ latest: run(6, 1), caseCount: 7 }, { minScore: 3, maxFailed: 1 })).toEqual({ ok: true });
  });
});

describe('nextReleaseStatus', () => {
  it('publish：draft → active；指定灰度比例 → gray', () => {
    expect(nextReleaseStatus(S.draft, 'publish')).toBe(S.active);
    expect(nextReleaseStatus(S.draft, 'publish', 20)).toBe(S.gray);
    expect(nextReleaseStatus(S.draft, 'gray', 20)).toBe(S.gray);
    expect(DEFAULT_GRAY_PERCENT).toBeGreaterThan(0);
  });

  it('activate / rollback / retire 合法流转', () => {
    expect(nextReleaseStatus(S.gray, 'activate')).toBe(S.active);
    expect(nextReleaseStatus(S.active, 'rollback')).toBe(S.rolled_back);
    expect(nextReleaseStatus(S.gray, 'retire')).toBe(S.retired);
    expect(nextReleaseStatus(S.active, 'retire')).toBe(S.retired);
  });

  it('非法流转抛 409 INVALID_RELEASE_STATE', () => {
    const cases: [string, Parameters<typeof nextReleaseStatus>[1]][] = [
      [S.active, 'publish'],
      [S.draft, 'activate'],
      [S.gray, 'rollback'],
      [S.rolled_back, 'activate'],
      [S.retired, 'retire'],
    ];
    for (const [status, action] of cases) {
      try {
        nextReleaseStatus(status, action);
        throw new Error('should throw');
      } catch (err) {
        expect(err).toBeInstanceOf(ApiError);
        expect((err as ApiError).status).toBe(409);
        expect((err as ApiError).code).toBe('INVALID_RELEASE_STATE');
      }
    }
  });
});

describe('inGray', () => {
  it('0% 全不命中，100% 全命中', () => {
    for (let i = 0; i < 50; i++) {
      expect(inGray('cap', `p${i}`, 0)).toBe(false);
      expect(inGray('cap', `p${i}`, 100)).toBe(true);
    }
  });

  it('同一输入确定性命中，与哈希取模一致', () => {
    const h = hashString('cap:p1') % 100;
    expect(inGray('cap', 'p1', h + 1)).toBe(true);
    expect(inGray('cap', 'p1', h)).toBe(false);
    expect(inGray('cap', 'p1', 30)).toBe(inGray('cap', 'p1', 30));
  });

  it('比例近似预期：30% 时 1000 个项目命中 20%–40%', () => {
    const hits = Array.from({ length: 1000 }, (_, i) => i).filter((i) => inGray('cap', `p${i}`, 30)).length;
    expect(hits / 1000).toBeGreaterThan(0.2);
    expect(hits / 1000).toBeLessThan(0.4);
  });

  it('门禁阈值：默认取环境变量，DB 合法值覆盖、非法值回退默认', () => {
    const savedMin = process.env.EVAL_GATE_MIN_SCORE;
    delete process.env.EVAL_GATE_MIN_SCORE;
    expect(envDefaults().gates).toEqual({ minScore: 3, maxFailed: 0 });
    process.env.EVAL_GATE_MIN_SCORE = '4';
    const defaults = envDefaults();
    expect(defaults.gates.minScore).toBe(4);
    if (savedMin === undefined) delete process.env.EVAL_GATE_MIN_SCORE;
    else process.env.EVAL_GATE_MIN_SCORE = savedMin;
    expect(mergeSettings({ gates: { minScore: 4.5, maxFailed: 2 } }, defaults).gates).toEqual({ minScore: 4.5, maxFailed: 2 });
    expect(mergeSettings({ gates: { minScore: 'x' } }, defaults).gates).toEqual(defaults.gates);
    expect(mergeSettings(null, defaults).gates).toEqual(defaults.gates);
  });
});

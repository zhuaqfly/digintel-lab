import { describe, expect, it, vi } from 'vitest';

// 纯函数测试：发布门禁 / 状态机 / 灰度分桶（数据库部分由冒烟覆盖）
vi.mock('@digintel/db', () => ({ prisma: {}, Prisma: {} }));

import { ApiError } from '@/lib/api';
import { DEFAULT_GRAY_PERCENT, evaluateGate, evaluateRetrievalGate, hashString, inGray, isRetrievalRunStale, nextReleaseStatus, RELEASE_STATUS as S, retrievalConfigFingerprint, retrievalCorpusFingerprint } from './marketplace';
import { RETRIEVAL_CONFIG_PREFIX, retrievalHitIds, retrievalRunStamp } from '@/lib/kb/retrieval-eval';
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
  const FP = '1a2b3c4d';
  const KB = '9f8e7d6c';
  /** 检索回归运行：均分 = 通过占比 × 5；skillVersion 缺省为与当前一致的 cfg:<检索配置指纹>|kb:<命中条目内容指纹>（可传入旧格式 / null 模拟历史记录） */
  const run = (passed: number, failed: number, stamp: string | null = retrievalRunStamp(FP, KB)) => ({ id: 'r1', passed, failed, avgScore: (passed / (passed + failed)) * 5, skillVersion: stamp });
  /** 门禁输入：当前用例数缺省 7，当前检索配置指纹 FP、命中条目内容指纹 KB */
  const input = (latest: ReturnType<typeof run> | null, caseCount = 7) => ({ latest, caseCount, fingerprint: FP, corpusFingerprint: KB });

  it('无用例 → 不设门禁；有用例但尚无运行记录 → 不通过', () => {
    expect(evaluateRetrievalGate(input(null, 0), config)).toEqual({ ok: true });
    const r = evaluateRetrievalGate(input(null), config);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/尚无运行记录/);
  });

  it('用例数与最近一次运行不一致（增删用例后未重跑）→ 不通过', () => {
    const r = evaluateRetrievalGate(input(run(5, 0)), config);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/用例已变更.*5 条.*7 条/);
  });

  it('运行时的检索配置指纹与当前不一致（修改检索配置后未重跑 / 旧记录无指纹）→ 不通过', () => {
    const changed = evaluateRetrievalGate(input(run(7, 0, retrievalRunStamp('00000000', KB))), config);
    expect(changed.ok).toBe(false);
    expect(changed.reason).toMatch(/检索配置/);
    expect(evaluateRetrievalGate(input(run(7, 0, null)), config).ok).toBe(false);
  });

  it('运行时命中条目的内容指纹与当前不一致（命中的知识条目被修改 / 删除后未重跑 / 旧记录无内容指纹）→ 不通过', () => {
    const changed = evaluateRetrievalGate(input(run(7, 0, retrievalRunStamp(FP, '00000000'))), config);
    expect(changed.ok).toBe(false);
    expect(changed.reason).toMatch(/命中的知识条目/);
    // 仅记录检索配置指纹、没有 kb 段的旧运行无法证明命中条目未变更，同样要求重跑
    const legacy = evaluateRetrievalGate(input(run(7, 0, RETRIEVAL_CONFIG_PREFIX + FP)), config);
    expect(legacy.ok).toBe(false);
    expect(legacy.reason).toMatch(/命中的知识条目/);
  });

  it('isRetrievalRunStale：无运行 / 用例数 / 配置 / 命中条目指纹不一致才算过期；质量不达标（失败数 / 均分）不算，无用例不算', () => {
    expect(isRetrievalRunStale(input(null, 0))).toBe(false);
    expect(isRetrievalRunStale(input(null))).toBe(true);
    expect(isRetrievalRunStale(input(run(5, 0)))).toBe(true);
    expect(isRetrievalRunStale(input(run(7, 0, retrievalRunStamp('00000000', KB))))).toBe(true);
    expect(isRetrievalRunStale(input(run(7, 0, retrievalRunStamp(FP, '00000000'))))).toBe(true);
    // 内容未变但失败数超限 / 均分不足：门禁不通过，但重跑结果相同，启动不重复运行
    expect(isRetrievalRunStale(input(run(5, 2)))).toBe(false);
    expect(evaluateRetrievalGate(input(run(5, 2)), config).ok).toBe(false);
    expect(isRetrievalRunStale(input(run(7, 0)))).toBe(false);
    // 过期原因均提示服务下次启动会自动重跑
    expect(evaluateRetrievalGate(input(run(5, 0)), config).reason).toMatch(/服务下次启动时也会自动重跑/);
  });

  it('失败数 / 均分按与 Skill 评测相同的阈值判定', () => {
    const failed = evaluateRetrievalGate(input(run(6, 1)), config);
    expect(failed.ok).toBe(false);
    expect(failed.reason).toMatch(/未通过用例 1 条/);
    // 放宽失败数上限后，均分不足仍不通过（3/7 通过 ≈ 2.14）
    const low = evaluateRetrievalGate(input(run(3, 4)), { minScore: 3, maxFailed: 4 });
    expect(low.ok).toBe(false);
    expect(low.reason).toMatch(/均分 2\.14 低于门禁 3/);
    expect(evaluateRetrievalGate(input(run(7, 0)), config)).toEqual({ ok: true });
    expect(evaluateRetrievalGate(input(run(6, 1)), { minScore: 3, maxFailed: 1 })).toEqual({ ok: true });
  });
});

describe('retrievalConfigFingerprint（检索配置指纹）', () => {
  it('同一配置指纹稳定；检索条数 / 同义词 / 条目类型权重 / 向量权重 / embedding 模型任一变更即不同；脱敏配置不参与', () => {
    const base = envDefaults().knowledge;
    const fp = retrievalConfigFingerprint(base, '');
    expect(fp).toMatch(/^[0-9a-f]{8}$/);
    expect(retrievalConfigFingerprint({ ...base }, '')).toBe(fp);
    expect(retrievalConfigFingerprint({ ...base, topK: base.topK + 1 }, '')).not.toBe(fp);
    expect(retrievalConfigFingerprint({ ...base, synonyms: ['尽调:尽职调查'] }, '')).not.toBe(fp);
    expect(retrievalConfigFingerprint({ ...base, kindWeights: { ...base.kindWeights, methodology: base.kindWeights.methodology + 0.1 } }, '')).not.toBe(fp);
    expect(retrievalConfigFingerprint({ ...base, vectorWeight: 0.7 }, '')).not.toBe(fp);
    expect(retrievalConfigFingerprint(base, 'text-embedding-v3')).not.toBe(fp);
    expect(retrievalConfigFingerprint({ ...base, redactEnabled: !base.redactEnabled }, '')).toBe(fp);
  });
});

describe('retrievalCorpusFingerprint（命中条目内容指纹）与 retrievalRunStamp / retrievalHitIds', () => {
  it('同一组条目指纹稳定且与传入顺序无关；增删条目 / 内容或标题变更即不同；不修改入参', () => {
    const items = [{ id: 'b', title: 'T2', contentHash: 'h2' }, { id: 'a', title: 'T1', contentHash: 'h1' }, { id: 'c', title: 'T3', contentHash: 'h3' }];
    const fp = retrievalCorpusFingerprint(items);
    expect(fp).toMatch(/^[0-9a-f]{8}$/);
    expect(retrievalCorpusFingerprint([...items].reverse())).toBe(fp);
    expect(retrievalCorpusFingerprint([...items, { id: 'd', title: 'T4', contentHash: 'h4' }])).not.toBe(fp);
    expect(retrievalCorpusFingerprint(items.slice(0, 2))).not.toBe(fp);
    expect(retrievalCorpusFingerprint(items.map((i) => (i.id === 'a' ? { ...i, contentHash: 'changed' } : i)))).not.toBe(fp);
    expect(retrievalCorpusFingerprint(items.map((i) => (i.id === 'a' ? { ...i, title: 'changed' } : i)))).not.toBe(fp);
    expect(items.map((i) => i.id)).toEqual(['b', 'a', 'c']);
  });

  it('运行戳 = cfg:<检索配置指纹>|kb:<命中条目内容指纹>，配置或命中条目任一不同即不同', () => {
    expect(retrievalRunStamp('1a2b3c4d', '9f8e7d6c')).toBe('cfg:1a2b3c4d|kb:9f8e7d6c');
    expect(retrievalRunStamp('1a2b3c4d', '00000000')).not.toBe(retrievalRunStamp('1a2b3c4d', '9f8e7d6c'));
    expect(retrievalRunStamp('00000000', '9f8e7d6c')).not.toBe(retrievalRunStamp('1a2b3c4d', '9f8e7d6c'));
  });

  it('retrievalHitIds：汇总全部用例命中条目 id 并去重；无结果 / null 为空集', () => {
    const hit = (id: string) => ({ id, title: `T-${id}`, source: 'file:x', kind: 'methodology', score: 3 });
    const results = [
      { name: 'c1', query: 'q1', passed: true, expect: [], unexpected: [], hits: [hit('a'), hit('b')], latencyMs: 1 },
      { name: 'c2', query: 'q2', passed: true, expect: [], unexpected: [], hits: [hit('b'), hit('c')], latencyMs: 1 },
      { name: 'c3', query: 'q3', passed: false, expect: [], unexpected: [], hits: [], latencyMs: 1 },
    ];
    expect(retrievalHitIds(results)).toEqual(['a', 'b', 'c']);
    expect(retrievalHitIds([])).toEqual([]);
    expect(retrievalHitIds(null)).toEqual([]);
    expect(retrievalHitIds(undefined)).toEqual([]);
    // 指纹只覆盖传入的条目：运行与门禁只传入命中条目，未命中的条目新增 / 修改不参与；命中条目内容变更则不同
    const hitItems = [{ id: 'a', title: 'A', contentHash: 'ha' }, { id: 'b', title: 'B', contentHash: 'hb' }];
    const unrelated = { id: 'zzz', title: 'Z', contentHash: 'hz' };
    const fpHits = retrievalCorpusFingerprint(hitItems);
    expect(retrievalCorpusFingerprint([...hitItems, unrelated])).not.toBe(fpHits);
    expect(retrievalCorpusFingerprint(hitItems.map((i) => (i.id === 'a' ? { ...i, contentHash: 'changed' } : i)))).not.toBe(fpHits);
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

import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { aggregateRetrieval, evaluateRetrievalCase, loadEvalCases, loadRetrievalCases, parseRetrievalFile } from './index.js';

const hit = (id: string, title: string, score = 1) => ({ id, title, source: `skill:${id}`, kind: 'methodology', score });

describe('检索用例文件', () => {
  it('结构不合法时抛错并带文件名', () => {
    expect(() => parseRetrievalFile('cases: []', 'bad.yaml')).toThrow(/bad\.yaml/);
    expect(() => parseRetrievalFile('cases:\n  - name: x\n    query: 数据治理\n', 'bad.yaml')).toThrow(/expect_titles/);
  });

  it('解析：exclude_titles 缺省为空；加载目录时合并全部 *.yaml 并忽略其它文件；目录不存在返回空', async () => {
    const parsed = parseRetrievalFile('cases:\n  - name: 甲\n    query: 数据治理组织\n    expect_titles: [数据治理体系建设]\n    exclude_titles: [零售]\n  - name: 乙\n    query: DCMM\n    expect_titles: [DCMM]\n');
    expect(parsed).toEqual([
      { name: '甲', query: '数据治理组织', expectTitles: ['数据治理体系建设'], excludeTitles: ['零售'] },
      { name: '乙', query: 'DCMM', expectTitles: ['DCMM'], excludeTitles: [] },
    ]);

    const dir = await mkdtemp(path.join(os.tmpdir(), 'retrieval-cases-'));
    await writeFile(path.join(dir, 'b.yaml'), 'cases:\n  - name: 乙\n    query: q2\n    expect_titles: [t2]\n');
    await writeFile(path.join(dir, 'a.yml'), 'cases:\n  - name: 甲\n    query: q1\n    expect_titles: [t1]\n');
    await writeFile(path.join(dir, 'README.md'), '# 不是用例');
    const cases = await loadRetrievalCases(dir);
    expect(cases.map((c) => c.name)).toEqual(['甲', '乙']);
    expect(await loadRetrievalCases(path.join(dir, 'missing'))).toEqual([]);
  });

  it('capabilities/evals/retrieval 的用例可解析且 Skill 用例加载器不会读到它', async () => {
    const evalsDir = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../capabilities/evals');
    const cases = await loadRetrievalCases(path.join(evalsDir, 'retrieval'));
    expect(cases.length).toBeGreaterThanOrEqual(5);
    const skillFiles = await loadEvalCases(evalsDir);
    expect(skillFiles.every((f) => f.skill !== 'retrieval')).toBe(true);
  });
});

describe('evaluateRetrievalCase', () => {
  const c = { name: '用例', query: '数据治理', expectTitles: ['数据治理体系建设', '零售集团'], excludeTitles: ['零售业数字化画像'] };
  const hits = [hit('dg', '数据治理体系建设', 5), hit('mfg', '制造业数字化画像', 3), hit('retail', '零售集团数据治理体系建设案例', 2)];

  it('期望标题全部命中（记录名次）且排除标题未出现 → 通过', () => {
    const r = evaluateRetrievalCase(c, hits, 12);
    expect(r.passed).toBe(true);
    expect(r.expect).toEqual([
      { title: '数据治理体系建设', rank: 1 },
      { title: '零售集团', rank: 3 },
    ]);
    expect(r.unexpected).toEqual([]);
    expect(r.hits.map((h) => h.id)).toEqual(['dg', 'mfg', 'retail']);
    expect(r.latencyMs).toBe(12);
  });

  it('匹配不区分大小写；期望缺失或排除项出现 → 不通过并列出原因', () => {
    const r = evaluateRetrievalCase({ ...c, excludeTitles: ['制造业'] }, hits, 0);
    expect(r.passed).toBe(false);
    expect(r.expect[1]).toEqual({ title: '零售集团', rank: 3 });
    expect(r.unexpected).toEqual(['制造业']);
    const miss = evaluateRetrievalCase(c, [hit('x', 'DCMM 评估')], 0);
    expect(miss.passed).toBe(false);
    expect(miss.expect.map((e) => e.rank)).toEqual([null, null]);
    expect(evaluateRetrievalCase({ ...c, expectTitles: ['dcmm'] }, [hit('x', 'DCMM 评估')], 0).passed).toBe(true);
  });
});

describe('aggregateRetrieval', () => {
  it('均分 = 通过占比 × 5（保留两位）；无结果为 0', () => {
    const mk = (passed: boolean, latencyMs: number) => evaluateRetrievalCase({ name: 'x', query: 'q', expectTitles: ['t'], excludeTitles: [] }, passed ? [hit('a', 't')] : [], latencyMs);
    expect(aggregateRetrieval([mk(true, 10), mk(false, 30), mk(true, 20)])).toMatchObject({ total: 3, passed: 2, failed: 1, avgScore: 3.33, latencyMs: 60 });
    expect(aggregateRetrieval([])).toMatchObject({ total: 0, passed: 0, failed: 0, avgScore: 0, latencyMs: 0 });
  });
});

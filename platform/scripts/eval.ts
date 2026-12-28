// Skill 评测 CLI：npm run eval -- --skill <skillId> [--case <用例名>]...  |  npm run eval -- --all [--concurrency N]（全部有用例的 Skill）
// 发布前回归：复用 apps/web/lib/evals（经 tsx 路径别名解析），任一用例未通过则退出码 1
import dotenv from 'dotenv';
import path from 'node:path';

async function main() {
  dotenv.config({ path: path.resolve(process.cwd(), '.env'), quiet: true });
  process.env.DIGINTEL_CAPABILITIES_DIR ??= path.resolve(process.cwd(), 'capabilities');
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const skillIds = flag('skill')?.split(',').map((s) => s.trim()).filter(Boolean) ?? [];
  const all = args.includes('--all');
  if (!skillIds.length && !all) {
    console.error('用法：npm run eval -- --skill <skillId[,skillId...]> [--case <用例名>]...  或  npm run eval -- --all [--concurrency N]');
    process.exit(2);
  }
  const caseNames = args.flatMap((a, i) => (a === '--case' && args[i + 1] ? [args[i + 1]] : []));

  const { listEvalSkills, runSkillEval, saveEvalRun } = await import('../apps/web/lib/evals');
  const skills = await listEvalSkills();
  const targets = all ? skills : skills.filter((s) => skillIds.includes(s.id));
  if (targets.length !== skillIds.length) {
    console.error(`Skill「${skillIds.filter((id) => !targets.some((s) => s.id === id)).join(', ') || skillId}」不存在或尚无评测用例`);
    process.exit(2);
  }

  // 并发：--concurrency N（--all 缺省 3；每个 Skill 约 3 条用例 × 生成 + 评审，单次模型调用可达分钟级）
  const concurrency = Math.max(1, Math.min(Number(flag('concurrency')) || (all ? 3 : 1), 8));
  const rows: ({ skill: string; passed: number; total: number; avg: number; error?: string } | undefined)[] = new Array(targets.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= targets.length) return;
      const skill = targets[i];
      const lines: string[] = [`评测 Skill：${skill.name}（${skill.id}）`];
      try {
        const total = caseNames.length || skill.cases.length;
        const result = await runSkillEval({
          skillId: skill.id,
          caseNames,
          onCase: (r, j) => lines.push(`  [${j + 1}/${total}] ${r.passed ? '✓' : '✗'} ${r.name} — ${r.rubricScore.toFixed(1)} 分`),
        });
        for (const r of result.summary.results) {
          if (r.passed) continue;
          const failed = r.assertions.filter((a) => !a.ok).map((a) => a.detail ?? (a.type === 'include' ? `缺少「${a.term}」` : `出现「${a.term}」`));
          lines.push(`  ✗ ${r.name}：${[...failed, r.reviewError].filter(Boolean).join('；') || 'rubric 得分不足'}（${r.rubricScore.toFixed(1)} 分）`);
        }
        lines.push(`  结果：${result.summary.passed}/${result.summary.total} 通过，均分 ${result.summary.avgScore.toFixed(2)}，模型 ${result.model}，耗时 ${result.latencyMs} ms`);
        if (process.env.DATABASE_URL) lines.push(`  已写入 EvalRun：${(await saveEvalRun(result)).id}`);
        rows[i] = { skill: skill.id, passed: result.summary.passed, total: result.summary.total, avg: result.summary.avgScore };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        lines.push(`  ✗ 运行失败：${message}`);
        rows[i] = { skill: skill.id, passed: 0, total: skill.cases.length, avg: 0, error: message };
      }
      done += 1;
      console.log(`\n[${done}/${targets.length}]${concurrency > 1 ? ` ${skill.id}` : ''}\n${lines.join('\n')}`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (all) {
    console.log('\n==== 汇总 ====');
    for (const r of rows) console.log(`${r && r.passed === r.total ? '✓' : '✗'} ${r?.skill.padEnd(32) ?? ''} ${r?.passed ?? 0}/${r?.total ?? 0}  均分 ${(r?.avg ?? 0).toFixed(2)}${r?.error ? `  ${r.error}` : ''}`);
    console.log(`全部通过的 Skill：${rows.filter((r) => r && r.passed === r.total).length} / ${rows.length}`);
  }
  if (rows.some((r) => !r || r.passed < r.total)) process.exit(1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

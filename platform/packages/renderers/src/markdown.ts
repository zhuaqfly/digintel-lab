// DeliverableIR → Markdown
import { sourceLabel, type DeliverableIR, type IRSection } from '@digintel/ir';

function tableToMd(t: { headers: string[]; rows: string[][] }): string {
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, '<br>');
  const lines = [`| ${t.headers.map(esc).join(' | ')} |`, `| ${t.headers.map(() => '---').join(' | ')} |`];
  for (const row of t.rows) lines.push(`| ${t.headers.map((_, i) => esc(row[i] ?? '')).join(' | ')} |`);
  return lines.join('\n');
}

function sectionToMd(s: IRSection, depth: number): string {
  const hashes = '#'.repeat(Math.min(depth, 6));
  const out: string[] = [`${hashes} ${s.heading}`, ''];
  for (const p of s.paragraphs) out.push(p, '');
  if (s.bullets.length) out.push(...s.bullets.map((b) => `- ${b}`), '');
  for (const t of s.tables) out.push(tableToMd(t), '');
  for (const sub of s.sections) out.push(sectionToMd(sub, depth + 1));
  return out.join('\n');
}

export function renderMarkdown(ir: DeliverableIR): string {
  const out: string[] = [`# ${ir.title}`, ''];
  if (ir.subtitle) out.push(`> ${ir.subtitle}`, '');
  const m = ir.meta ?? {};
  const metaLines = [m.client && `客户：${m.client}`, m.project && `项目：${m.project}`, m.stage && `阶段：${m.stage}`, m.author && `作者：${m.author}`, m.date && `日期：${m.date}`].filter(
    (x): x is string => Boolean(x),
  );
  if (metaLines.length) out.push(...metaLines, '', '---', '');
  for (const s of ir.sections) out.push(sectionToMd(s, 2), '');
  if (ir.sources.length) out.push('---', '', '## 参考资料', '', ...ir.sources.map((s) => `- ${sourceLabel(s)}`), '');
  return out.join('\n').trimEnd() + '\n';
}

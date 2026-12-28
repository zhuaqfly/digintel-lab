// 交付物：对话结论（Markdown）→ DeliverableIR → markdown / docx
import { parseDeliverableIR, type DeliverableIR, type IRSection, type IRSource } from '@digintel/ir';
import { renderMarkdown } from '@digintel/renderers';
import type { Message } from '@digintel/db';

/** 把 assistant 输出的 Markdown 解析为章节树（支持 ## / ### 标题、列表、表格、段落） */
export function irFromMarkdown(title: string, markdown: string, meta?: DeliverableIR['meta'], sources: IRSource[] = []): DeliverableIR {
  const root: IRSection[] = [];
  /** synthetic：标题前自动生成的「概述」，遇到真正的标题时让位，避免后续章节被嵌套进去 */
  const stack: { level: number; section: IRSection; synthetic?: boolean }[] = [];
  let paragraph: string[] = [];
  let table: { headers: string[]; rows: string[][] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length) {
      const target = stack.at(-1)?.section;
      if (target) target.paragraphs.push(paragraph.join(''));
      paragraph = [];
    }
  };
  const flushTable = () => {
    if (table && table.rows.length) {
      stack.at(-1)?.section.tables.push(table);
    }
    table = null;
  };
  const closeTo = (level: number) => {
    while (stack.length && (stack.at(-1)!.synthetic || stack.at(-1)!.level >= level)) stack.pop();
  };

  for (const raw of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flushParagraph();
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      flushParagraph();
      flushTable();
      const level = h[1].length;
      const section: IRSection = { heading: h[2].trim(), paragraphs: [], bullets: [], tables: [], sections: [] };
      closeTo(level);
      const parent = stack.at(-1)?.section;
      if (parent) parent.sections.push(section);
      else root.push(section);
      stack.push({ level, section });
      continue;
    }
    const current = stack.at(-1)?.section;
    if (!current) {
      // 标题前的内容：全文无标题时归入「结论」，否则归入「概述」
      const hasHeading = /^#{1,3}\s+\S/m.test(markdown);
      const overview: IRSection = { heading: hasHeading ? '概述' : '结论', paragraphs: [], bullets: [], tables: [], sections: [] };
      root.push(overview);
      stack.push({ level: 1, section: overview, synthetic: true });
    }
    const target = stack.at(-1)!.section;

    if (line.startsWith('|')) {
      flushParagraph();
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      const isSep = cells.every((c) => /^:?-{3,}:?$/.test(c));
      if (isSep) continue;
      if (!table) table = { headers: cells, rows: [] };
      else table.rows.push(cells);
      continue;
    }
    flushTable();
    const li = /^[-*]\s+(.*)$/.exec(line);
    if (li) {
      flushParagraph();
      target.bullets.push(li[1]);
      continue;
    }
    paragraph.push(line);
  }
  flushParagraph();
  flushTable();
  return parseDeliverableIR({ title, meta, sections: root, sources });
}

export function irFromMessages(title: string, messages: Message[], meta?: DeliverableIR['meta']): DeliverableIR {
  const assistant = messages.filter((m) => m.role === 'assistant').map((m) => m.content.trim()).filter(Boolean);
  const users = messages.filter((m) => m.role === 'user' && m.content.trim()).slice(-5);
  const body = assistant.join('\n\n') || users.map((m) => m.content.trim()).join('\n\n');
  const sources: IRSource[] = users.map((m) => ({ kind: 'message', ref: m.id, label: `用户输入：${m.content.trim().slice(0, 60)}` }));
  return irFromMarkdown(title, body, meta, sources);
}

export function renderIrToMarkdown(ir: DeliverableIR): string {
  return renderMarkdown(ir);
}

// 知识分块：按标题 / 段落聚合，超长段落按句子切分并带重叠
export interface ChunkOptions {
  /** 单块最大字符数（缺省 1200） */
  maxChars?: number;
  /** 块间重叠字符数（默认 150） */
  overlap?: number;
}

export const DEFAULT_CHUNK_CHARS = 1200;
export const DEFAULT_CHUNK_OVERLAP = 150;

function splitLong(text: string, maxChars: number, overlap: number): string[] {
  const out: string[] = [];
  const sentences = text.split(/(?<=[。！？；!?\s])/).filter((s) => s);
  let buf = '';
  const flush = () => {
    const piece = buf.trim();
    if (piece) out.push(piece);
    buf = '';
  };
  for (const s of sentences) {
    if (s.length > maxChars) {
      flush();
      for (let i = 0; i < s.length; i += Math.max(1, maxChars - overlap)) out.push(s.slice(i, i + maxChars));
      continue;
    }
    if (buf.length + s.length > maxChars) {
      flush();
      // 保留上一块尾部作为重叠上下文
      const tail = out.at(-1)?.slice(-overlap);
      if (tail) buf = tail;
    }
    buf += s;
  }
  flush();
  return out;
}

/** 把一篇文本切成若干块；空文本返回 [] */
export function chunkText(text: string, options: ChunkOptions = {}): string[] {
  const maxChars = options.maxChars ?? DEFAULT_CHUNK_CHARS;
  const overlap = options.overlap ?? DEFAULT_CHUNK_OVERLAP;
  const paragraphs = text.replace(/\r\n/g, '\n').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  if (!paragraphs.length) return [];

  const blocks: string[] = [];
  for (const p of paragraphs) {
    if (p.length > maxChars) blocks.push(...splitLong(p, maxChars, overlap));
    else blocks.push(p);
  }

  const chunks: string[] = [];
  let current = '';
  for (const block of blocks) {
    const isHeading = /^#{1,6}\s/.test(block);
    if (current && (current.length + block.length + 2 > maxChars || isHeading)) {
      chunks.push(current);
      current = '';
    }
    current = current ? `${current}\n\n${block}` : block;
  }
  if (current.trim()) chunks.push(current);
  return chunks;
}

/** 生成检索摘要：去掉 Markdown 标记，截断到指定长度 */
export function snippetOf(text: string, max = 160): string {
  const flat = text.replace(/[#>*`|]/g, ' ').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** 对话注入用的摘录窗口：围绕首个命中词截取，避免只取块首而把命中内容截掉 */
export function windowAround(text: string, terms: { term: string }[], size = 800): string {
  const flat = text.replace(/\s+/g, ' ');
  let pos = -1;
  for (const t of terms) {
    const i = flat.toLowerCase().indexOf(t.term.toLowerCase());
    if (i >= 0 && (pos < 0 || i < pos)) pos = i;
  }
  if (pos < 0) return flat.slice(0, size);
  const start = Math.max(0, pos - Math.floor(size / 4));
  return flat.slice(start, start + size);
}

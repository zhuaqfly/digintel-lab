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

/** 对话注入用的摘录窗口：选取命中词最密集的窗口（并列取最靠前，命中词前置 1/4 作上文），避免只取块首而把密集命中的内容截掉；无命中取块首 */
export function windowAround(text: string, terms: { term: string }[], size = 800): string {
  const flat = text.replace(/\s+/g, ' ');
  if (flat.length <= size) return flat;
  const hay = flat.toLowerCase();
  const hits: number[] = [];
  for (const t of terms) {
    const term = t.term.toLowerCase();
    if (!term) continue;
    let idx = hay.indexOf(term);
    while (idx >= 0) {
      hits.push(idx);
      idx = hay.indexOf(term, idx + term.length);
    }
  }
  if (!hits.length) return flat.slice(0, size);
  hits.sort((a, b) => a - b);
  let bestStart = 0;
  let bestCount = -1;
  for (let i = 0; i < hits.length; i++) {
    const start = Math.max(0, hits[i] - Math.floor(size / 4));
    const end = start + size;
    let count = 0;
    for (let j = i; j < hits.length && hits[j] < end; j++) count++;
    if (count > bestCount) {
      bestCount = count;
      bestStart = start;
    }
  }
  return flat.slice(bestStart, bestStart + size);
}

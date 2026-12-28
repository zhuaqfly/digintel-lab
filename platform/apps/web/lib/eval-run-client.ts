// 评测运行的浏览器端：POST /api/eval/runs 以 SSE 逐例推送；能力详情抽屉与评测回归工具页共用
import type { CaseResult } from '@digintel/eval';

export interface RunRow {
  id: string;
  skillId: string;
  model: string;
  passed: number;
  failed: number;
  avgScore: number;
  skillVersion: string | null;
  results: CaseResult[];
  createdAt: string;
}
export type CaseRow = CaseResult & { index: number };

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? `请求失败 ${res.status}`);
  return data as T;
}

/** 运行单个 Skill 的评测（SSE：case 逐例 / error / done），返回本次 RunRow；opts.catalog = 评测目录（待发布）版本而非线上有效目录 */
export async function streamEvalRun(skillId: string, onCase?: (c: CaseRow) => void, opts?: { catalog?: boolean }): Promise<RunRow> {
  const res = await fetch('/api/eval/runs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ skillId, catalog: opts?.catalog }) });
  if (!res.ok || !res.body) {
    const d = await res.json().catch(() => null);
    throw new Error(d?.error?.message ?? `请求失败 ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let run: RunRow | null = null;
  for (;;) {
    const { done: eof, value } = await reader.read();
    if (eof) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';
    for (const ev of events) {
      const lines = ev.split('\n');
      let eventName = 'message';
      let data = '';
      for (const line of lines) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (!data) continue;
      const payload = JSON.parse(data);
      if (eventName === 'case') onCase?.(payload as CaseRow);
      else if (eventName === 'error') throw new Error(payload.message);
      else if (eventName === 'done') run = payload.run as RunRow;
    }
  }
  if (!run) throw new Error('评测流已结束但未收到结果');
  return run;
}

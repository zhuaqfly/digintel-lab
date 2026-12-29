// 检索测试（仅管理员）：GET /api/admin/knowledge/search?q= — 按当前配置（topK / 同义词）在全局范围检索，返回命中与实际检索词，用于调试检索配置
import { z } from 'zod';
import { handle, json, parseWith } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { searchKnowledge, termsFor } from '@/lib/kb/search';
import { getSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';

const QuerySchema = z.object({ q: z.string().trim().min(1).max(500) });

export const GET = handle(async (req) => {
  const admin = await requireAdmin();
  const { q } = parseWith(QuerySchema, Object.fromEntries(new URL(req.url).searchParams));
  const { knowledge } = await getSettings();
  const items = await searchKnowledge({ query: q, userId: admin.id });
  return json({ items, terms: termsFor(q, knowledge.synonyms).map(({ term, weight }) => ({ term, weight })) });
});

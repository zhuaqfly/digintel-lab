// 系统配置（仅管理员）：GET 脱敏读取 / PUT 按组保存（事务 + 审计）
import { z } from 'zod';
import { handle, json, parseWith, readJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { backfillAndReevaluate } from '@/lib/kb/vectors';
import { getSettings, maskSecret, saveSettingGroup, SETTING_GROUPS, type LlmSettings } from '@/lib/settings';

const PutSchema = z.object({
  group: z.enum(SETTING_GROUPS),
  value: z.unknown(),
});

/** 模型网关组对外脱敏：两把密钥只回显掩码与是否已配置 */
function publicLlm(llm: LlmSettings) {
  const { apiKey, embeddingApiKey, ...rest } = llm;
  return { ...rest, apiKey: maskSecret(apiKey), apiKeySet: Boolean(apiKey), embeddingApiKey: maskSecret(embeddingApiKey), embeddingApiKeySet: Boolean(embeddingApiKey) };
}

export const GET = handle(async () => {
  await requireAdmin();
  const s = await getSettings();
  return json({ settings: { ...s, llm: publicLlm(s.llm) } });
});

export const PUT = handle(async (req) => {
  const admin = await requireAdmin();
  const { group, value } = parseWith(PutSchema, await readJson(req));
  // 模型网关：apiKey / embeddingApiKey 空串 / 缺省 = 保留当前密钥；null = 清除
  let next = value;
  if (group === 'llm' && value && typeof value === 'object') {
    const { apiKey, embeddingApiKey, ...rest } = value as Record<string, unknown>;
    const current = (await getSettings()).llm;
    const mergedKey = (incoming: unknown, fallback: string) => {
      const merged = incoming === null || incoming === undefined ? '' : String(incoming).trim();
      return merged || (incoming === null ? '' : fallback);
    };
    next = { ...rest, apiKey: mergedKey(apiKey, current.apiKey), embeddingApiKey: mergedKey(embeddingApiKey, current.embeddingApiKey) };
  }
  const saved = await saveSettingGroup(group, next, admin.id);
  if (group === 'llm') {
    // 配置 / 更换 / 清除 embedding 模型后立即为缺向量的分块补齐并自动重跑检索回归（后台进行，不阻塞响应；服务启动时也会回填一次）；向量化用量记到操作的管理员
    void backfillAndReevaluate(admin.id).then((r) => {
      if (r.embedded || r.failed) console.log(`[settings] 知识分块向量化：embedded=${r.embedded} failed=${r.failed}`);
      const e = r.eval;
      console.log(`[settings] 检索回归：${e.status}${e.status === 'error' ? `（${e.error}）` : ''}`);
    });
  }
  return json({ ok: true, group, settings: { ...saved, llm: publicLlm(saved.llm) } });
});

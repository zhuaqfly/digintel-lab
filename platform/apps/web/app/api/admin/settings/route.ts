// 系统配置（仅管理员）：GET 脱敏读取 / PUT 按组保存（事务 + 审计）
import { z } from 'zod';
import { handle, json, parseWith, readJson } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { getSettings, maskSecret, saveSettingGroup, SETTING_GROUPS } from '@/lib/settings';

const PutSchema = z.object({
  group: z.enum(SETTING_GROUPS),
  value: z.unknown(),
});

export const GET = handle(async () => {
  await requireAdmin();
  const s = await getSettings();
  const { apiKey, ...llm } = s.llm;
  return json({
    settings: {
      ...s,
      llm: { ...llm, apiKey: maskSecret(apiKey), apiKeySet: Boolean(apiKey) },
    },
  });
});

export const PUT = handle(async (req) => {
  const admin = await requireAdmin();
  const { group, value } = parseWith(PutSchema, await readJson(req));
  // 模型网关：apiKey 空串 / 缺省 = 保留当前密钥；null = 清除
  let next = value;
  if (group === 'llm' && value && typeof value === 'object') {
    const { apiKey, ...rest } = value as Record<string, unknown>;
    const current = (await getSettings()).llm.apiKey;
    const merged = apiKey === null || apiKey === undefined ? '' : String(apiKey).trim();
    next = { ...rest, apiKey: merged || (apiKey === null ? '' : current) };
  }
  const saved = await saveSettingGroup(group, next, admin.id);
  return json({ ok: true, group, settings: { ...saved, llm: { ...saved.llm, apiKey: maskSecret(saved.llm.apiKey), apiKeySet: Boolean(saved.llm.apiKey) } } });
});

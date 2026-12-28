// 企业转型图列表
import { handle, json } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { listEnterprises } from '@/lib/ontology';

export const GET = handle(async () => {
  await requireUser();
  return json({ enterprises: await listEnterprises() });
});

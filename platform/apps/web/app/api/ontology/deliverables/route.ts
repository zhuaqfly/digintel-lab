// 可绑定到 Artifact 的交付物节点：参考本体中的 + ?enterpriseId 指定企业图中的
import { handle, json } from '@/lib/api';
import { requireUser } from '@/lib/auth/server';
import { listDeliverables } from '@/lib/ontology';

export const GET = handle(async (req) => {
  await requireUser();
  const enterpriseId = new URL(req.url).searchParams.get('enterpriseId');
  return json({ deliverables: await listDeliverables(enterpriseId) });
});

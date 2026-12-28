// 发布任务：GET 进行中 + 最近完成的任务（含历史落库记录；前端轮询，页面可随时离开再回来）；DELETE 清除已完成任务
import { handle, json } from '@/lib/api';
import { requireAdmin } from '@/lib/auth/server';
import { clearFinishedReleaseJobs, listReleaseJobs } from '@/lib/marketplace-jobs';

export const GET = handle(async () => {
  await requireAdmin();
  return json({ jobs: await listReleaseJobs() });
});

export const DELETE = handle(async () => {
  await requireAdmin();
  await clearFinishedReleaseJobs();
  return json({ ok: true });
});

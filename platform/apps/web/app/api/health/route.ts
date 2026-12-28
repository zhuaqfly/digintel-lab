// 健康检查（无需登录）：供容器 healthcheck / 负载均衡探活；数据库不可达时返回 503
import { prisma } from '@digintel/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  let db: 'up' | 'down' = 'down';
  try {
    await prisma.$queryRaw`SELECT 1`;
    db = 'up';
  } catch {
    db = 'down';
  }
  return Response.json({ status: db === 'up' ? 'ok' : 'degraded', db, time: new Date().toISOString() }, { status: db === 'up' ? 200 : 503, headers: { 'cache-control': 'no-store' } });
}

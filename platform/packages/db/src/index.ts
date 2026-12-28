// Prisma 客户端单例（Prisma 7 + @prisma/adapter-pg）
// 使用 globalThis 缓存，避免 Next dev 热更新时反复创建连接池
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client/client.js';

function create(): PrismaClient {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('缺少 DATABASE_URL：请复制 platform/.env.example 为 platform/.env 并填写');
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

const globalForDb = globalThis as unknown as { __digintelPrisma?: PrismaClient };

export const prisma: PrismaClient = (globalForDb.__digintelPrisma ??= create());

export { DEFAULT_TENANT_ID } from './constants.js';

export { Prisma } from './generated/client/client.js';
export type * from './generated/client/client.js';

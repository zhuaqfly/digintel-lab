// Prisma CLI 配置（Prisma 7）：显式加载工作区根目录的 .env
import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

dotenv.config({ path: ['../../.env', '.env'], quiet: true });

if (!process.env.DATABASE_URL) {
  throw new Error('缺少 DATABASE_URL：请复制 platform/.env.example 为 platform/.env 并填写');
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: { url: process.env.DATABASE_URL },
});

import type { NextConfig } from 'next';
import path from 'node:path';
import dotenv from 'dotenv';

// Next 只读取 apps/web 下的 .env*；工作区统一配置在 platform/.env，这里显式加载（不覆盖已存在的变量）
dotenv.config({ path: path.resolve(process.cwd(), '../../.env'), quiet: true });

const nextConfig: NextConfig = {
  transpilePackages: ['@digintel/core', '@digintel/db', '@digintel/ir', '@digintel/renderers', '@digintel/eval'],
  serverExternalPackages: ['@prisma/client', '@prisma/client-engine-runtime', '@prisma/adapter-pg', 'pg', 'exceljs', 'pptxgenjs'],
  webpack(config) {
    // 工作区包为 NodeNext ESM（源码内以 .js 扩展名导入 .ts），webpack 需按扩展名别名解析
    config.resolve.extensionAlias = { ...config.resolve.extensionAlias, '.js': ['.ts', '.tsx', '.js'] };
    return config;
  },
};

export default nextConfig;

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

// 单一测试配置：root 固定为 platform/，使各 workspace 包在自身目录运行时也能命中 include
export default defineConfig({
  root,
  resolve: {
    alias: { '@': path.resolve(root, 'apps/web') },
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/web/src/**/*.test.ts', 'apps/web/lib/**/*.test.ts', 'apps/web/components/**/*.test.ts'],
    environment: 'node',
    exclude: ['**/node_modules/**', '**/.next/**', '**/generated/**'],
  },
});

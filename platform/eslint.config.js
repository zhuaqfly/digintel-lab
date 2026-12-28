// ESLint 9 flat config（ESLint 9 + typescript-eslint）
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// 跨目录引用围栏：包之间只走 @digintel/* 包名入口；web 内只用 @/ 别名；禁止相对路径跨包、禁止引用包内 src / generated
const CROSS_PACKAGE = {
  patterns: [
    {
      group: ['**/packages/*/src/**', '**/packages/*/generated/**', '**/apps/*/app/**', '**/apps/*/lib/**', '**/apps/*/components/**'],
      message: '禁止相对路径跨目录引用：包之间用 @digintel/* 包名，web 内用 @/ 别名',
    },
    { regex: '^@digintel/[^/]+/(src|generated|dist)/', message: '禁止引用包内部路径，请使用包入口导出' },
  ],
};
// 领域包额外禁止反向依赖应用层
const PACKAGE_PATTERNS = [...CROSS_PACKAGE.patterns, { group: ['@digintel/web', '@/**'], message: '领域包不得依赖应用层' }];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/.next/**',
      '**/dist/**',
      '**/generated/**',
      '**/var/**',
      'capabilities/vendor/**', // 第三方技能原样引入，不参与 lint
      'apps/web/next-env.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  // 测试与脚本：放宽 any 限制
  {
    files: ['**/*.test.ts', 'scripts/**'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  // 全仓：包边界（见 CROSS_PACKAGE）
  {
    files: ['apps/**', 'packages/**'],
    rules: { 'no-restricted-imports': ['error', CROSS_PACKAGE] },
  },
  // 组件层不直接访问数据库：取数放在 app 的服务端组件或 @/lib，再以 props 传给组件
  {
    files: ['apps/web/components/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { ...CROSS_PACKAGE, paths: [{ name: '@digintel/db', message: '组件层不得直接访问数据库，请由页面取数后以 props 传入' }] },
      ],
    },
  },
  // 领域包不得反向依赖应用层
  {
    files: ['packages/**'],
    rules: { 'no-restricted-imports': ['error', { ...CROSS_PACKAGE, patterns: PACKAGE_PATTERNS }] },
  },
  // 纯领域包不得依赖数据库
  {
    files: ['packages/core/**', 'packages/ir/**', 'packages/renderers/**', 'packages/eval/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { ...CROSS_PACKAGE, patterns: PACKAGE_PATTERNS, paths: [{ name: '@digintel/db', message: 'core / ir / renderers / eval 为纯领域包，不得依赖数据库包' }] },
      ],
    },
  },
);

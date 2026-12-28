#!/usr/bin/env bash
# 容器入口：等待数据库可连接 → 迁移 → 种子（管理员 / 默认租户）→ 启动 Web
set -euo pipefail
cd /app

echo "[entrypoint] 等待数据库可连接..."
until node -e "
const { Client } = require('pg');
const c = new Client({ connectionString: process.env.DATABASE_URL });
c.connect()
  .then(() => c.end())
  .then(() => process.exit(0))
  .catch(() => process.exit(1));
"; do
  echo "[entrypoint] 数据库未就绪，5 秒后重试"
  sleep 5
done
echo "[entrypoint] 数据库已就绪"

echo "[entrypoint] 执行数据库迁移"
npm run db:deploy

echo "[entrypoint] 写入种子数据"
npm run db:seed

echo "[entrypoint] 启动 Web 服务（端口 3000）"
exec npm run start -w @digintel/web -- -p 3000

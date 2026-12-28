# 私有化部署镜像：node:22-bookworm-slim 多阶段（依赖安装 → 构建 → 完整工作区运行时）
# 构建上下文为 platform/（见 infra/docker-compose.prod.yml），能力目录 capabilities/ 随镜像打包
# 基础镜像可通过 --build-arg BASE_IMAGE=... 指定镜像站地址（如 docker.1ms.run/library/node:22-bookworm-slim）
ARG BASE_IMAGE=node:22-bookworm-slim
FROM ${BASE_IMAGE} AS deps
WORKDIR /app
# 先复制清单以利用缓存：npm ci 按锁文件安装整个工作区
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/ir/package.json packages/ir/
COPY packages/renderers/package.json packages/renderers/
COPY packages/eval/package.json packages/eval/
RUN npm ci

FROM deps AS build
COPY . .
# 生成 Prisma 客户端并构建（prisma.config.ts / @digintel/db 在加载时要求 DATABASE_URL 存在，构建阶段不建立连接）
ENV DATABASE_URL="postgresql://build:build@localhost:5432/build"
RUN npm run db:generate
RUN npm run build

FROM ${BASE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV DINTEL_CAPABILITIES_DIR=/app/capabilities
# 运行阶段复制整个工作区（含 node_modules、.next、capabilities/ 与迁移文件）
COPY --from=build /app /app
EXPOSE 3000
CMD ["bash", "infra/entrypoint.sh"]

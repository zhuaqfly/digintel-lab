-- pgvector 扩展（镜像 pgvector/pgvector:pg16 自带；非超级用户部署时需事先由 DBA 执行）
CREATE EXTENSION IF NOT EXISTS vector;

-- AlterTable
ALTER TABLE "KnowledgeChunk" ADD COLUMN     "embedding" vector,
ADD COLUMN     "embeddingModel" TEXT;

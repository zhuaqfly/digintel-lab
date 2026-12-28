-- AlterTable
ALTER TABLE "Artifact" ADD COLUMN     "clientConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "clientConfirmedById" TEXT;

-- AlterTable
ALTER TABLE "EvalRun" ADD COLUMN     "skillVersion" TEXT;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "tenantId" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "tenantId" TEXT;

-- CreateTable
CREATE TABLE "Tenant" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrchestrationRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "stageKey" TEXT,
    "goal" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'planning',
    "currentStep" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrchestrationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrchestrationStep" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "agentId" TEXT NOT NULL,
    "skillId" TEXT,
    "title" TEXT NOT NULL,
    "objective" TEXT NOT NULL,
    "dependsOn" INTEGER[],
    "status" TEXT NOT NULL DEFAULT 'pending',
    "output" TEXT,
    "reflection" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "OrchestrationStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CapabilityRelease" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "capabilityId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "grayPercent" INTEGER NOT NULL DEFAULT 0,
    "snapshot" JSONB NOT NULL,
    "notes" TEXT,
    "evalRunId" TEXT,
    "releasedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activatedAt" TIMESTAMP(3),

    CONSTRAINT "CapabilityRelease_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Tenant_status_idx" ON "Tenant"("status");

-- CreateIndex
CREATE INDEX "OrchestrationRun_projectId_idx" ON "OrchestrationRun"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "OrchestrationStep_runId_position_key" ON "OrchestrationStep"("runId", "position");

-- CreateIndex
CREATE INDEX "CapabilityRelease_kind_capabilityId_status_idx" ON "CapabilityRelease"("kind", "capabilityId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CapabilityRelease_kind_capabilityId_version_key" ON "CapabilityRelease"("kind", "capabilityId", "version");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrchestrationRun" ADD CONSTRAINT "OrchestrationRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrchestrationRun" ADD CONSTRAINT "OrchestrationRun_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrchestrationStep" ADD CONSTRAINT "OrchestrationStep_runId_fkey" FOREIGN KEY ("runId") REFERENCES "OrchestrationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CapabilityRelease" ADD CONSTRAINT "CapabilityRelease_releasedById_fkey" FOREIGN KEY ("releasedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 默认租户：存量用户 / 项目回填（id 与 packages/db/src/seed.ts DEFAULT_TENANT_ID 一致）
INSERT INTO "Tenant" ("id", "name", "status", "createdAt", "updatedAt")
VALUES ('00000000-0000-7000-8000-000000000001', '默认租户', 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

UPDATE "User" SET "tenantId" = '00000000-0000-7000-8000-000000000001' WHERE "tenantId" IS NULL;
UPDATE "Project" SET "tenantId" = '00000000-0000-7000-8000-000000000001' WHERE "tenantId" IS NULL;

-- CreateTable
CREATE TABLE "ReleaseJob" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "capabilityId" TEXT NOT NULL,
    "capabilityName" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "grayPercent" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'running',
    "phase" TEXT NOT NULL,
    "casesDone" INTEGER NOT NULL DEFAULT 0,
    "casesTotal" INTEGER NOT NULL DEFAULT 0,
    "passed" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "avgScore" DOUBLE PRECISION,
    "lastCase" TEXT,
    "evalRunId" TEXT,
    "releaseId" TEXT,
    "error" TEXT,
    "errorCode" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "startedById" TEXT NOT NULL,

    CONSTRAINT "ReleaseJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReleaseJob_status_startedAt_idx" ON "ReleaseJob"("status", "startedAt");

-- CreateIndex
CREATE INDEX "ReleaseJob_kind_capabilityId_status_idx" ON "ReleaseJob"("kind", "capabilityId", "status");

-- AddForeignKey
ALTER TABLE "ReleaseJob" ADD CONSTRAINT "ReleaseJob_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

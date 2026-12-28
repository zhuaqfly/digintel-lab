-- AlterTable
ALTER TABLE "UsageRecord" ADD COLUMN     "skillId" TEXT;

-- CreateIndex
CREATE INDEX "UsageRecord_skillId_idx" ON "UsageRecord"("skillId");

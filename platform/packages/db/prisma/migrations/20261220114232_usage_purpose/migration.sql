-- AlterTable
ALTER TABLE "UsageRecord" ADD COLUMN     "purpose" TEXT;

-- CreateIndex
CREATE INDEX "UsageRecord_purpose_idx" ON "UsageRecord"("purpose");

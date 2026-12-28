-- AlterTable
ALTER TABLE "Assessment" ADD COLUMN     "outcomes" TEXT[] DEFAULT ARRAY[]::TEXT[];

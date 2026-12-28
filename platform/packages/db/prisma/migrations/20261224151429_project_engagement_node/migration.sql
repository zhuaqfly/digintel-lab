-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "engagementNodeId" TEXT;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_engagementNodeId_fkey" FOREIGN KEY ("engagementNodeId") REFERENCES "OntologyNode"("id") ON DELETE SET NULL ON UPDATE CASCADE;

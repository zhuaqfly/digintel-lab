-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "enterpriseId" TEXT;

-- CreateTable
CREATE TABLE "OntologySchema" (
    "id" TEXT NOT NULL,
    "ontologyId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "definition" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OntologySchema_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Enterprise" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "industry" TEXT NOT NULL,
    "profile" JSONB NOT NULL DEFAULT '{}',
    "schemaVersionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Enterprise_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OntologyNode" (
    "id" TEXT NOT NULL,
    "enterpriseId" TEXT,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "summary" TEXT,
    "status" TEXT NOT NULL DEFAULT 'confirmed',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "attrs" JSONB,
    "maturity" JSONB,
    "roi" JSONB,
    "refs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OntologyNode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OntologyEdge" (
    "id" TEXT NOT NULL,
    "fromId" TEXT NOT NULL,
    "toId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OntologyEdge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OntologyEngagement" (
    "id" TEXT NOT NULL,
    "enterpriseId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "summary" TEXT,
    "diagnosis" TEXT[],
    "planning" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OntologyEngagement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OntologySchema_ontologyId_version_key" ON "OntologySchema"("ontologyId", "version");

-- CreateIndex
CREATE INDEX "OntologyNode_enterpriseId_idx" ON "OntologyNode"("enterpriseId");

-- CreateIndex
CREATE INDEX "OntologyNode_type_idx" ON "OntologyNode"("type");

-- CreateIndex
CREATE INDEX "OntologyEdge_toId_type_idx" ON "OntologyEdge"("toId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "OntologyEdge_fromId_type_toId_key" ON "OntologyEdge"("fromId", "type", "toId");

-- CreateIndex
CREATE UNIQUE INDEX "OntologyEngagement_enterpriseId_name_key" ON "OntologyEngagement"("enterpriseId", "name");

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_enterpriseId_fkey" FOREIGN KEY ("enterpriseId") REFERENCES "Enterprise"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Enterprise" ADD CONSTRAINT "Enterprise_schemaVersionId_fkey" FOREIGN KEY ("schemaVersionId") REFERENCES "OntologySchema"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OntologyNode" ADD CONSTRAINT "OntologyNode_enterpriseId_fkey" FOREIGN KEY ("enterpriseId") REFERENCES "Enterprise"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OntologyEdge" ADD CONSTRAINT "OntologyEdge_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "OntologyNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OntologyEdge" ADD CONSTRAINT "OntologyEdge_toId_fkey" FOREIGN KEY ("toId") REFERENCES "OntologyNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OntologyEngagement" ADD CONSTRAINT "OntologyEngagement_enterpriseId_fkey" FOREIGN KEY ("enterpriseId") REFERENCES "Enterprise"("id") ON DELETE CASCADE ON UPDATE CASCADE;

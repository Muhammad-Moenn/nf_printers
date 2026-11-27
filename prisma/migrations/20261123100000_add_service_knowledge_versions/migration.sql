CREATE TYPE "ServiceKnowledgeStatus" AS ENUM ('RESEARCHED', 'VERIFIED', 'REJECTED');

CREATE TYPE "ServiceKnowledgeDecision" AS ENUM ('VERIFY', 'REJECT', 'REQUEST_REFRESH');

CREATE TABLE "ServiceKnowledgeVersion" (
    "id" TEXT NOT NULL,
    "serviceKey" VARCHAR(120) NOT NULL,
    "serviceName" VARCHAR(180) NOT NULL,
    "country" VARCHAR(120) NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "ServiceKnowledgeStatus" NOT NULL DEFAULT 'RESEARCHED',
    "knowledge" JSONB NOT NULL,
    "researchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdById" VARCHAR(120) NOT NULL,
    "reviewedById" VARCHAR(120),
    "reviewedAt" TIMESTAMP(3),
    "reviewNotes" VARCHAR(1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ServiceKnowledgeVersion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ServiceKnowledgeReviewEvent" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "reviewerId" VARCHAR(120) NOT NULL,
    "decision" "ServiceKnowledgeDecision" NOT NULL,
    "notes" VARCHAR(1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ServiceKnowledgeReviewEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ServiceKnowledgeVersion_serviceKey_country_version_key"
ON "ServiceKnowledgeVersion"("serviceKey", "country", "version");

CREATE INDEX "ServiceKnowledgeVersion_serviceKey_country_status_expiresAt_idx"
ON "ServiceKnowledgeVersion"("serviceKey", "country", "status", "expiresAt");

CREATE INDEX "ServiceKnowledgeVersion_createdAt_idx"
ON "ServiceKnowledgeVersion"("createdAt");

CREATE INDEX "ServiceKnowledgeReviewEvent_versionId_createdAt_idx"
ON "ServiceKnowledgeReviewEvent"("versionId", "createdAt");

CREATE INDEX "ServiceKnowledgeReviewEvent_reviewerId_createdAt_idx"
ON "ServiceKnowledgeReviewEvent"("reviewerId", "createdAt");

ALTER TABLE "ServiceKnowledgeReviewEvent"
ADD CONSTRAINT "ServiceKnowledgeReviewEvent_versionId_fkey"
FOREIGN KEY ("versionId") REFERENCES "ServiceKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

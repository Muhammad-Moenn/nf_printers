CREATE TYPE "RequirementAnalysisStatus" AS ENUM (
  'NEEDS_CLARIFICATION',
  'NEEDS_REVIEW',
  'READY_FOR_NEXT_PHASE'
);

CREATE TABLE "PrintingRequirementAnalysis" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "serviceKey" TEXT NOT NULL,
  "originalSubmission" JSONB NOT NULL,
  "currentSubmission" JSONB NOT NULL,
  "analysisResult" JSONB NOT NULL,
  "clarificationRound" INTEGER NOT NULL DEFAULT 0,
  "status" "RequirementAnalysisStatus" NOT NULL DEFAULT 'NEEDS_CLARIFICATION',
  "designFileKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "PrintingRequirementAnalysis_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PrintingRequirementAnalysis_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "PrintingRequirementAnalysis_userId_createdAt_idx"
  ON "PrintingRequirementAnalysis"("userId", "createdAt");

CREATE INDEX "PrintingRequirementAnalysis_status_updatedAt_idx"
  ON "PrintingRequirementAnalysis"("status", "updatedAt");

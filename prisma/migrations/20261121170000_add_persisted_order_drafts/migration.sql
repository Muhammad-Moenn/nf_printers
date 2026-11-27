CREATE TYPE "OrderDraftStatus" AS ENUM ('ACTIVE', 'SUBMITTED', 'CANCELLED');

CREATE TABLE "OrderDraft" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "initialSnapshot" JSONB NOT NULL,
  "currentSnapshot" JSONB NOT NULL,
  "fieldChangeHistory" JSONB,
  "analysisStale" BOOLEAN NOT NULL DEFAULT TRUE,
  "status" "OrderDraftStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "OrderDraft_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrderDraft_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "OrderDraft_userId_status_updatedAt_idx"
  ON "OrderDraft"("userId", "status", "updatedAt");

ALTER TABLE "PrintingRequirementAnalysis"
  ADD COLUMN "orderDraftId" TEXT;

CREATE INDEX "PrintingRequirementAnalysis_orderDraftId_createdAt_idx"
  ON "PrintingRequirementAnalysis"("orderDraftId", "createdAt");

ALTER TABLE "PrintingRequirementAnalysis"
  ADD CONSTRAINT "PrintingRequirementAnalysis_orderDraftId_fkey"
  FOREIGN KEY ("orderDraftId") REFERENCES "OrderDraft"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Order"
  ADD COLUMN "orderDraftId" TEXT;

CREATE UNIQUE INDEX "Order_orderDraftId_key" ON "Order"("orderDraftId");

ALTER TABLE "Order"
  ADD CONSTRAINT "Order_orderDraftId_fkey"
  FOREIGN KEY ("orderDraftId") REFERENCES "OrderDraft"("id") ON DELETE SET NULL ON UPDATE CASCADE;

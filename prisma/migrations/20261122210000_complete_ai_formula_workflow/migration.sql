-- Keep formula reuse tied to an exact input/rate signature. Empty signatures
-- are retained for legacy rows and are checked in bounded application code.
ALTER TABLE "PricingFormula"
  ADD COLUMN "inputSignature" CHAR(64) NOT NULL DEFAULT '',
  ADD COLUMN "rateSignature" CHAR(64) NOT NULL DEFAULT '';

CREATE INDEX "PricingFormula_serviceKey_componentKey_status_inputSignature_rateSignature_idx"
  ON "PricingFormula"("serviceKey", "componentKey", "status", "inputSignature", "rateSignature");

ALTER TYPE "PricingFormulaStatus" ADD VALUE 'CORRECTION_REQUESTED';
ALTER TYPE "PricingFormulaReviewDecision" ADD VALUE 'REQUEST_CORRECTIONS';

CREATE TABLE "PricingFormulaToolAudit" (
  "id" TEXT NOT NULL,
  "analysisId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "formulaId" TEXT,
  "toolName" VARCHAR(80) NOT NULL,
  "outcome" VARCHAR(40) NOT NULL,
  "input" JSONB NOT NULL,
  "result" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PricingFormulaToolAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PricingFormulaToolAudit_analysisId_createdAt_idx"
  ON "PricingFormulaToolAudit"("analysisId", "createdAt");
CREATE INDEX "PricingFormulaToolAudit_userId_createdAt_idx"
  ON "PricingFormulaToolAudit"("userId", "createdAt");
CREATE INDEX "PricingFormulaToolAudit_formulaId_createdAt_idx"
  ON "PricingFormulaToolAudit"("formulaId", "createdAt");

ALTER TABLE "PricingFormulaToolAudit"
  ADD CONSTRAINT "PricingFormulaToolAudit_analysisId_fkey"
    FOREIGN KEY ("analysisId") REFERENCES "PrintingRequirementAnalysis"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "PricingFormulaToolAudit_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "PricingFormulaToolAudit_formulaId_fkey"
    FOREIGN KEY ("formulaId") REFERENCES "PricingFormula"("id") ON DELETE SET NULL ON UPDATE CASCADE;

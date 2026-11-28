CREATE TYPE "PricingEstimateStatus" AS ENUM ('COMPLETE', 'PARTIAL', 'REVIEW_REQUIRED');

ALTER TABLE "MarketRateObservation"
  ADD COLUMN "specifications" JSONB NOT NULL DEFAULT '{}';

ALTER TABLE "PricingFormula"
  ADD COLUMN "approvedAt" TIMESTAMP(3),
  ADD COLUMN "approvedById" TEXT,
  ADD COLUMN "calculationPattern" VARCHAR(80) NOT NULL DEFAULT 'legacy',
  ADD COLUMN "createdByKind" VARCHAR(20) NOT NULL DEFAULT 'AI',
  ADD COLUMN "previousVersionId" TEXT,
  ADD COLUMN "processSignature" CHAR(64) NOT NULL DEFAULT '',
  ADD COLUMN "rejectionReason" VARCHAR(1000),
  ADD COLUMN "steps" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "testCases" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "validationResults" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "waitingOrders" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "PricingEstimate" (
  "id" TEXT NOT NULL,
  "analysisId" TEXT NOT NULL,
  "orderId" TEXT,
  "createdById" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "status" "PricingEstimateStatus" NOT NULL DEFAULT 'PARTIAL',
  "pricingReady" BOOLEAN NOT NULL DEFAULT false,
  "adminReviewRequired" BOOLEAN NOT NULL DEFAULT true,
  "currency" CHAR(3),
  "subtotal" DECIMAL(18,4),
  "grandTotal" DECIMAL(18,4),
  "lowTotal" DECIMAL(18,4),
  "highTotal" DECIMAL(18,4),
  "uncertaintyPercent" DECIMAL(9,6),
  "uncertaintyLevel" VARCHAR(20) NOT NULL DEFAULT 'high',
  "calculationSignature" CHAR(64) NOT NULL,
  "result" JSONB NOT NULL,
  "formulaSnapshots" JSONB NOT NULL,
  "rateSnapshots" JSONB NOT NULL,
  "unresolved" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PricingEstimate_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PricingPolicy" (
  "id" TEXT NOT NULL,
  "key" VARCHAR(80) NOT NULL,
  "settings" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PricingPolicy_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PricingPolicy_key_key" ON "PricingPolicy"("key");
CREATE UNIQUE INDEX "PricingEstimate_analysisId_version_key" ON "PricingEstimate"("analysisId", "version");
CREATE INDEX "PricingEstimate_analysisId_createdAt_idx" ON "PricingEstimate"("analysisId", "createdAt");
CREATE INDEX "PricingEstimate_orderId_createdAt_idx" ON "PricingEstimate"("orderId", "createdAt");
CREATE INDEX "PricingEstimate_calculationSignature_idx" ON "PricingEstimate"("calculationSignature");
CREATE INDEX "PricingEstimate_pricingReady_adminReviewRequired_createdAt_idx" ON "PricingEstimate"("pricingReady", "adminReviewRequired", "createdAt");
CREATE INDEX "PricingFormula_calculationPattern_status_processSignature_i_idx" ON "PricingFormula"("calculationPattern", "status", "processSignature", "inputSignature", "rateSignature", "version");
CREATE INDEX "PricingFormula_status_waitingOrders_createdAt_idx" ON "PricingFormula"("status", "waitingOrders", "createdAt");

ALTER TABLE "PricingFormula"
  ADD CONSTRAINT "PricingFormula_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "PricingFormula_previousVersionId_fkey" FOREIGN KEY ("previousVersionId") REFERENCES "PricingFormula"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PricingEstimate"
  ADD CONSTRAINT "PricingEstimate_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "PrintingRequirementAnalysis"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "PricingEstimate_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "PricingEstimate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "PricingPolicy" ("id", "key", "settings", "updatedAt", "createdAt") VALUES (
  'default-pricing-policy',
  'default',
  '{"pricingLocationSource":"CUSTOMER_ALL_COSTS","freshnessDays":{"PAPER":14,"PRINTING":30,"BINDING":45,"LAMINATION":30,"CUTTING":30,"OTHER_FINISHING":30},"minimumConfidence":"MEDIUM","onStaleResearchFailure":"UNPRICED","uncertaintyThresholds":{"low":0.1,"medium":0.25},"wastagePercentRange":{"minimum":0,"maximum":15},"maximumComponentCost":1000000000}'::jsonb,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
);

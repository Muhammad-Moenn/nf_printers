-- CreateEnum
CREATE TYPE "PricingFormulaStatus" AS ENUM ('VALIDATED', 'NEEDS_REVIEW', 'REJECTED', 'RETIRED');

-- CreateEnum
CREATE TYPE "PricingFormulaReviewDecision" AS ENUM ('APPROVE', 'REJECT', 'RETIRE');

-- CreateTable
CREATE TABLE "PricingFormula" (
    "id" TEXT NOT NULL,
    "formulaKey" VARCHAR(180) NOT NULL,
    "version" INTEGER NOT NULL,
    "componentKey" VARCHAR(180) NOT NULL,
    "componentLabel" VARCHAR(240) NOT NULL,
    "serviceKey" VARCHAR(120),
    "status" "PricingFormulaStatus" NOT NULL DEFAULT 'NEEDS_REVIEW',
    "calculationMethod" VARCHAR(80) NOT NULL DEFAULT 'SAFE_EXPRESSION_V1',
    "formula" JSONB NOT NULL,
    "inputSchema" JSONB NOT NULL,
    "rateRequirements" JSONB NOT NULL,
    "outputCurrency" CHAR(3),
    "outputUnit" VARCHAR(80) NOT NULL DEFAULT 'currency',
    "assumptions" JSONB NOT NULL,
    "sources" JSONB NOT NULL,
    "sourceAnalysisId" TEXT,
    "createdById" TEXT,
    "validatedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PricingFormula_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PricingFormulaReviewEvent" (
    "id" TEXT NOT NULL,
    "formulaId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "decision" "PricingFormulaReviewDecision" NOT NULL,
    "notes" VARCHAR(1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PricingFormulaReviewEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_MarketRateObservationToPricingFormula" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_MarketRateObservationToPricingFormula_AB_pkey" PRIMARY KEY ("A", "B")
);

-- CreateIndex
CREATE UNIQUE INDEX "PricingFormula_formulaKey_version_key" ON "PricingFormula"("formulaKey", "version");

-- CreateIndex
CREATE INDEX "PricingFormula_serviceKey_status_componentKey_idx" ON "PricingFormula"("serviceKey", "status", "componentKey");

-- CreateIndex
CREATE INDEX "PricingFormula_status_createdAt_idx" ON "PricingFormula"("status", "createdAt");

-- CreateIndex
CREATE INDEX "PricingFormula_sourceAnalysisId_idx" ON "PricingFormula"("sourceAnalysisId");

-- CreateIndex
CREATE INDEX "PricingFormulaReviewEvent_formulaId_createdAt_idx" ON "PricingFormulaReviewEvent"("formulaId", "createdAt");

-- CreateIndex
CREATE INDEX "PricingFormulaReviewEvent_reviewerId_createdAt_idx" ON "PricingFormulaReviewEvent"("reviewerId", "createdAt");

-- CreateIndex
CREATE INDEX "_MarketRateObservationToPricingFormula_B_index" ON "_MarketRateObservationToPricingFormula"("B");

-- AddForeignKey
ALTER TABLE "PricingFormula" ADD CONSTRAINT "PricingFormula_sourceAnalysisId_fkey" FOREIGN KEY ("sourceAnalysisId") REFERENCES "PrintingRequirementAnalysis"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PricingFormula" ADD CONSTRAINT "PricingFormula_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PricingFormulaReviewEvent" ADD CONSTRAINT "PricingFormulaReviewEvent_formulaId_fkey" FOREIGN KEY ("formulaId") REFERENCES "PricingFormula"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PricingFormulaReviewEvent" ADD CONSTRAINT "PricingFormulaReviewEvent_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_MarketRateObservationToPricingFormula" ADD CONSTRAINT "_MarketRateObservationToPricingFormula_A_fkey" FOREIGN KEY ("A") REFERENCES "MarketRateObservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_MarketRateObservationToPricingFormula" ADD CONSTRAINT "_MarketRateObservationToPricingFormula_B_fkey" FOREIGN KEY ("B") REFERENCES "PricingFormula"("id") ON DELETE CASCADE ON UPDATE CASCADE;

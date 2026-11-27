-- CreateTable
CREATE TABLE "PricingCalculationAudit" (
    "id" TEXT NOT NULL,
    "analysisId" TEXT,
    "orderId" TEXT,
    "formulaId" TEXT,
    "formulaKey" VARCHAR(180) NOT NULL,
    "formulaVersion" INTEGER NOT NULL,
    "componentKey" VARCHAR(180) NOT NULL,
    "status" VARCHAR(40) NOT NULL,
    "amount" DECIMAL(18,4),
    "currency" CHAR(3),
    "inputs" JSONB NOT NULL,
    "rates" JSONB NOT NULL,
    "unresolved" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PricingCalculationAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PricingCalculationAudit_analysisId_createdAt_idx" ON "PricingCalculationAudit"("analysisId", "createdAt");

-- CreateIndex
CREATE INDEX "PricingCalculationAudit_orderId_createdAt_idx" ON "PricingCalculationAudit"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "PricingCalculationAudit_formulaId_createdAt_idx" ON "PricingCalculationAudit"("formulaId", "createdAt");

-- CreateIndex
CREATE INDEX "PricingCalculationAudit_createdAt_idx" ON "PricingCalculationAudit"("createdAt");

-- AddForeignKey
ALTER TABLE "PricingCalculationAudit" ADD CONSTRAINT "PricingCalculationAudit_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "PrintingRequirementAnalysis"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PricingCalculationAudit" ADD CONSTRAINT "PricingCalculationAudit_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PricingCalculationAudit" ADD CONSTRAINT "PricingCalculationAudit_formulaId_fkey" FOREIGN KEY ("formulaId") REFERENCES "PricingFormula"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PricingCalculationAudit" ADD CONSTRAINT "PricingCalculationAudit_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

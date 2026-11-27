-- AlterTable
ALTER TABLE "MarketRateObservation" ADD COLUMN     "researchRunId" TEXT;

-- CreateTable
CREATE TABLE "MarketRateResearchRun" (
    "id" TEXT NOT NULL,
    "analysisId" TEXT,
    "createdById" TEXT NOT NULL,
    "country" VARCHAR(120) NOT NULL,
    "city" VARCHAR(120) NOT NULL,
    "serviceKey" VARCHAR(120) NOT NULL,
    "searchedCategories" "MarketRateCategory"[],
    "missingCategories" "MarketRateCategory"[],
    "foundRateCount" INTEGER NOT NULL DEFAULT 0,
    "searchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketRateResearchRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketRateResearchRun_country_city_searchedAt_idx" ON "MarketRateResearchRun"("country", "city", "searchedAt");

-- CreateIndex
CREATE INDEX "MarketRateResearchRun_searchedAt_missingCategories_idx" ON "MarketRateResearchRun"("searchedAt", "missingCategories");

-- CreateIndex
CREATE INDEX "MarketRateResearchRun_analysisId_idx" ON "MarketRateResearchRun"("analysisId");

-- CreateIndex
CREATE INDEX "MarketRateObservation_researchRunId_idx" ON "MarketRateObservation"("researchRunId");

-- AddForeignKey
ALTER TABLE "MarketRateObservation" ADD CONSTRAINT "MarketRateObservation_researchRunId_fkey" FOREIGN KEY ("researchRunId") REFERENCES "MarketRateResearchRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketRateResearchRun" ADD CONSTRAINT "MarketRateResearchRun_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "PrintingRequirementAnalysis"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketRateResearchRun" ADD CONSTRAINT "MarketRateResearchRun_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

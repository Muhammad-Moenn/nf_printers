-- CreateEnum
CREATE TYPE "MarketRateSourceType" AS ENUM ('INTERNAL_SUPPLIER', 'EXTERNAL_BENCHMARK');

-- CreateEnum
CREATE TYPE "MarketRateCategory" AS ENUM ('PAPER', 'PRINTING', 'BINDING', 'LAMINATION', 'CUTTING', 'OTHER_FINISHING');

-- CreateEnum
CREATE TYPE "MarketRateUnit" AS ENUM ('KG', 'REAM', 'SHEET', 'COPY', 'PAGE', 'SQUARE_METER', 'JOB', 'METER', 'PACK', 'SET');

-- CreateEnum
CREATE TYPE "MarketRateLocationMatch" AS ENUM ('CITY', 'COUNTRY', 'BROADER_REGION');

-- CreateEnum
CREATE TYPE "MarketRateConfidence" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "MarketRateVerificationStatus" AS ENUM ('UNVERIFIED', 'PENDING_REVIEW', 'VERIFIED', 'REVIEWED_BENCHMARK', 'REJECTED');

-- CreateEnum
CREATE TYPE "MarketRateReviewDecision" AS ENUM ('VERIFY_INTERNAL_RATE', 'ACCEPT_AS_BENCHMARK', 'REJECT', 'REQUEST_REVERIFICATION');

-- CreateTable
CREATE TABLE "MarketRateObservation" (
    "id" TEXT NOT NULL,
    "sourceType" "MarketRateSourceType" NOT NULL,
    "sourceName" VARCHAR(180) NOT NULL,
    "sourceUrl" VARCHAR(1000),
    "category" "MarketRateCategory" NOT NULL,
    "item" VARCHAR(240) NOT NULL,
    "country" VARCHAR(120) NOT NULL,
    "city" VARCHAR(120) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "sourceUnit" "MarketRateUnit" NOT NULL,
    "normalizedAmount" DECIMAL(18,4),
    "normalizedUnit" "MarketRateUnit",
    "normalizationMethod" VARCHAR(40) NOT NULL DEFAULT 'IDENTITY',
    "locationMatch" "MarketRateLocationMatch" NOT NULL,
    "locationNote" VARCHAR(500),
    "evidence" VARCHAR(1000),
    "confidence" "MarketRateConfidence",
    "verificationStatus" "MarketRateVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "researchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "analysisId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketRateObservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketRateReviewEvent" (
    "id" TEXT NOT NULL,
    "observationId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "decision" "MarketRateReviewDecision" NOT NULL,
    "notes" VARCHAR(1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketRateReviewEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketRateObservation_sourceType_verificationStatus_created_idx" ON "MarketRateObservation"("sourceType", "verificationStatus", "createdAt");

-- CreateIndex
CREATE INDEX "MarketRateObservation_country_city_category_item_idx" ON "MarketRateObservation"("country", "city", "category", "item");

-- CreateIndex
CREATE INDEX "MarketRateObservation_expiresAt_verificationStatus_idx" ON "MarketRateObservation"("expiresAt", "verificationStatus");

-- CreateIndex
CREATE INDEX "MarketRateObservation_analysisId_idx" ON "MarketRateObservation"("analysisId");

-- CreateIndex
CREATE INDEX "MarketRateReviewEvent_observationId_createdAt_idx" ON "MarketRateReviewEvent"("observationId", "createdAt");

-- CreateIndex
CREATE INDEX "MarketRateReviewEvent_reviewerId_createdAt_idx" ON "MarketRateReviewEvent"("reviewerId", "createdAt");

-- AddForeignKey
ALTER TABLE "MarketRateObservation" ADD CONSTRAINT "MarketRateObservation_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "PrintingRequirementAnalysis"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketRateObservation" ADD CONSTRAINT "MarketRateObservation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketRateReviewEvent" ADD CONSTRAINT "MarketRateReviewEvent_observationId_fkey" FOREIGN KEY ("observationId") REFERENCES "MarketRateObservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketRateReviewEvent" ADD CONSTRAINT "MarketRateReviewEvent_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

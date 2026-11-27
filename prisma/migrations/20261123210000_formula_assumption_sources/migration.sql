ALTER TABLE "PricingFormula"
  ADD COLUMN "assumptionSources" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "Order"
  ADD COLUMN "currency" CHAR(3);

ALTER TABLE "PricingFormula"
  ADD COLUMN "processCharacteristics" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "description" VARCHAR(500) NOT NULL DEFAULT '';

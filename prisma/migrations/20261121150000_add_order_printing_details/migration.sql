ALTER TABLE "Order"
  ADD COLUMN "paperBrand" TEXT,
  ADD COLUMN "customWidth" DOUBLE PRECISION,
  ADD COLUMN "customHeight" DOUBLE PRECISION,
  ADD COLUMN "sizeUnit" TEXT,
  ADD COLUMN "colorCount" INTEGER,
  ADD COLUMN "pageCount" INTEGER,
  ADD COLUMN "quantityUnit" TEXT,
  ADD COLUMN "country" TEXT,
  ADD COLUMN "city" TEXT;

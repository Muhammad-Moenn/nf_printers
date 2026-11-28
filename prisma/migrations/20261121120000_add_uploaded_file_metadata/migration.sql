-- Add validated metadata for privately stored uploads.
ALTER TABLE "UploadedFile" ADD COLUMN "name" TEXT,
ADD COLUMN "mimeType" TEXT,
ADD COLUMN "size" INTEGER;

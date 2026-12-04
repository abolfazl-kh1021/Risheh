ALTER TABLE "image_studio_assets"
  RENAME COLUMN "originalKey" TO "originalFilePath";
ALTER TABLE "image_studio_assets"
  RENAME COLUMN "processedKey" TO "processedFilePath";

ALTER TABLE "image_studio_assets"
  ALTER COLUMN "originalFilePath" DROP NOT NULL;

ALTER TABLE "image_studio_assets"
  ADD COLUMN "originalFileId" TEXT,
  ADD COLUMN "processedFileId" TEXT,
  ADD COLUMN "processingAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "claimedAt" TIMESTAMP(3),
  ADD COLUMN "agentId" TEXT;

CREATE INDEX "image_studio_assets_status_createdAt_idx"
  ON "image_studio_assets"("status", "createdAt");
CREATE INDEX "image_studio_assets_status_claimedAt_idx"
  ON "image_studio_assets"("status", "claimedAt");

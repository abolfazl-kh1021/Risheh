CREATE TABLE "image_studio_assets" (
  "id" TEXT NOT NULL,
  "uploaderId" TEXT NOT NULL,
  "artworkId" TEXT,
  "originalKey" TEXT NOT NULL,
  "processedKey" TEXT,
  "contentType" TEXT NOT NULL,
  "originalBytes" INTEGER NOT NULL,
  "processedBytes" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'UPLOADING',
  "selectedVariant" TEXT NOT NULL DEFAULT 'PROCESSED',
  "errorMessage" TEXT,
  "adminNotes" TEXT,
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "image_studio_assets_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "image_studio_assets_uploaderId_status_idx"
  ON "image_studio_assets"("uploaderId", "status");
CREATE INDEX "image_studio_assets_artworkId_status_idx"
  ON "image_studio_assets"("artworkId", "status");

ALTER TABLE "image_studio_assets"
  ADD CONSTRAINT "image_studio_assets_uploaderId_fkey"
  FOREIGN KEY ("uploaderId") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "image_studio_assets"
  ADD CONSTRAINT "image_studio_assets_artworkId_fkey"
  FOREIGN KEY ("artworkId") REFERENCES "artworks"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

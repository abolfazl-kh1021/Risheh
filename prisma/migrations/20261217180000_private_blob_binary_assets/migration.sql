-- Move new binary payloads out of PostgreSQL into the project's private Vercel Blob store.
-- Keep the nullable data column for existing records so no previously uploaded asset is lost.
ALTER TABLE "studio_binary_assets"
  ADD COLUMN "blobPathname" TEXT;

ALTER TABLE "studio_binary_assets"
  ALTER COLUMN "data" DROP NOT NULL;

CREATE UNIQUE INDEX "studio_binary_assets_blobPathname_key"
  ON "studio_binary_assets"("blobPathname");

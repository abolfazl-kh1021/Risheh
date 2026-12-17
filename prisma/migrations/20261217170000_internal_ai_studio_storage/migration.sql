CREATE TABLE "ai_studio_providers" (
  "id" TEXT NOT NULL,
  "studio" TEXT NOT NULL,
  "providerName" TEXT NOT NULL,
  "baseUrl" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "apiKeyEncrypted" TEXT NOT NULL,
  "testPath" TEXT NOT NULL DEFAULT '/v1/models',
  "generatePath" TEXT NOT NULL,
  "protocol" TEXT NOT NULL DEFAULT 'OPENAI_IMAGES_EDIT',
  "lastTestedAt" TIMESTAMP(3),
  "lastTestStatus" TEXT,
  "lastTestMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ai_studio_providers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ai_studio_providers_studio_key"
  ON "ai_studio_providers"("studio");

CREATE TABLE "studio_binary_assets" (
  "id" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "byteSize" INTEGER NOT NULL,
  "data" BYTEA NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "studio_binary_assets_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "studio_binary_assets_createdAt_idx"
  ON "studio_binary_assets"("createdAt");

-- Legacy agent/Colab jobs cannot be picked up after their executors are removed.
-- Make them explicitly retryable through the new in-site API flow.
UPDATE "product_3d_models"
SET
  "status" = 'FAILED',
  "generationProgress" = 0,
  "generationError" = 'این درخواست با عامل قدیمی ثبت شده بود؛ برای شروع مجدد از API جدید استفاده کنید.',
  "generationStage" = 'آماده تلاش مجدد با API جدید',
  "generationAgentId" = NULL,
  "generationClaimedAt" = NULL
WHERE "generationMethod" = 'IMAGE_TO_3D'
  AND "status" IN ('PENDING', 'PROCESSING')
  AND "modelFileId" IS NULL;

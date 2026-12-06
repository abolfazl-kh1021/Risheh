ALTER TABLE "product_3d_models"
  ADD COLUMN IF NOT EXISTS "modelFileId" TEXT,
  ADD COLUMN IF NOT EXISTS "generationProgress" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "generationError" TEXT,
  ADD COLUMN IF NOT EXISTS "generationAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "generationAgentId" TEXT,
  ADD COLUMN IF NOT EXISTS "generationClaimedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "generationProvider" TEXT,
  ADD COLUMN IF NOT EXISTS "generationStage" TEXT;

CREATE INDEX IF NOT EXISTS "product_3d_models_generationAgentId_generationClaimedAt_idx"
  ON "product_3d_models"("generationAgentId", "generationClaimedAt");

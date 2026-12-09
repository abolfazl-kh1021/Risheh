ALTER TABLE "product_3d_models" ADD COLUMN IF NOT EXISTS "templateId" TEXT;
ALTER TABLE "product_3d_models" ADD COLUMN IF NOT EXISTS "imageIndex" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "product_3d_models" ALTER COLUMN "generationMethod" SET DEFAULT 'TEMPLATE';
CREATE INDEX IF NOT EXISTS "product_3d_models_templateId_idx" ON "product_3d_models"("templateId");

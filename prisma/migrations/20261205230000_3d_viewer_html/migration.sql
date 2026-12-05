ALTER TABLE "product_3d_models" ADD COLUMN IF NOT EXISTS "viewerHtml" TEXT;
ALTER TABLE "product_3d_models" ADD COLUMN IF NOT EXISTS "viewerHtmlAt" TIMESTAMP(3);

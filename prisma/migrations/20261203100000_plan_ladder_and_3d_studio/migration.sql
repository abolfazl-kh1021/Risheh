-- ============================================================================
-- 20261203100000_plan_ladder_and_3d_studio
--
-- Brings the versioned Postgres migrations up to date with the v0.16.0
-- schema (seller-only membership ladder + Risheh 3D Studio). These objects
-- previously existed only through `prisma db push` (sandbox/dev workflow);
-- Docker, CI and Vercel use `prisma migrate deploy`, which replays migration
-- files only — so freshly provisioned databases lacked them and the demo seed
-- crashed with P2022 ("The column `order` does not exist in the current
-- database") on `prisma.subscriptionPlan.create()`.
--
-- Every statement is guarded (IF NOT EXISTS / duplicate_object trap) so that
-- databases provisioned earlier with `db push` — which already contain these
-- objects — migrate cleanly instead of erroring.
-- ============================================================================

-- 1) SubscriptionPlan.order — ladder position (free=0 … gold=3),
--    every plans list is ordered "order asc, price asc".
ALTER TABLE "subscription_plans"
  ADD COLUMN IF NOT EXISTS "order" INTEGER NOT NULL DEFAULT 0;

-- 2) PlanPurchase — a workshop's plan purchase/activation record (demo
--    gateway): the financial trail behind user.planId switches.
CREATE TABLE IF NOT EXISTS "plan_purchases" (
    "id" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "method" TEXT NOT NULL DEFAULT 'DEMO_GATEWAY',
    "reference" TEXT,
    "paidAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plan_purchases_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "plan_purchases_sellerId_idx"
  ON "plan_purchases"("sellerId");

CREATE INDEX IF NOT EXISTS "plan_purchases_planId_idx"
  ON "plan_purchases"("planId");

DO $$ BEGIN
  ALTER TABLE "plan_purchases"
    ADD CONSTRAINT "plan_purchases_sellerId_fkey"
    FOREIGN KEY ("sellerId") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "plan_purchases"
    ADD CONSTRAINT "plan_purchases_planId_fkey"
    FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3) Product3DModel — Risheh 3D Studio rows (360° program; GLB binaries live
--    in the private storage adapter, never inside PostgreSQL).
CREATE TABLE IF NOT EXISTS "product_3d_models" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "modelUrl" TEXT,
    "previewUrl" TEXT,
    "generationMethod" TEXT NOT NULL DEFAULT 'PROCEDURAL',
    "productType" TEXT NOT NULL DEFAULT 'FRAMED_ARTWORK',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "width" DOUBLE PRECISION,
    "height" DOUBLE PRECISION,
    "depth" DOUBLE PRECISION,
    "params" TEXT,
    "metadata" TEXT,
    "adminNotes" TEXT,
    "rejectionReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "approvedAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_3d_models_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "product_3d_models_productId_idx"
  ON "product_3d_models"("productId");

CREATE INDEX IF NOT EXISTS "product_3d_models_status_idx"
  ON "product_3d_models"("status");

DO $$ BEGIN
  ALTER TABLE "product_3d_models"
    ADD CONSTRAINT "product_3d_models_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "artworks"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

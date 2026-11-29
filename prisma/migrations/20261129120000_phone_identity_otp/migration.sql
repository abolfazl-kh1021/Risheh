-- Phone-identity auth + demo OTP (2026-11-29)
-- 1) Email becomes optional contact info; the mobile number is the login identity.
ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;
-- "users_email_key" unique index already exists (created in 20261118183627_postgres_init);
-- IF NOT EXISTS keeps this migration safe on every environment.
CREATE UNIQUE INDEX IF NOT EXISTS "users_email_key" ON "users"("email");
CREATE UNIQUE INDEX "users_phone_key" ON "users"("phone");

-- 2) Demo OTP codes for phone registration (code shown on screen — demo mode).
CREATE TABLE "phone_otps" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'REGISTER',
    "payload" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumed" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phone_otps_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "phone_otps_phone_consumed_idx" ON "phone_otps"("phone", "consumed");

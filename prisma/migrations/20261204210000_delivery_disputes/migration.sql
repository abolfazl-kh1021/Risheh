ALTER TABLE "orders"
ADD COLUMN "deliveredAt" TIMESTAMP(3);

-- Preserve the delivery event time for existing delivered orders.
UPDATE "orders" AS o
SET "deliveredAt" = COALESCE(
  (SELECT MIN(t."createdAt") FROM "tracking_events" AS t
   WHERE t."orderId" = o."id" AND t."status" = 'DELIVERED'),
  o."updatedAt"
)
WHERE o."status" = 'DELIVERED';


CREATE TABLE "delivery_disputes" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "buyerId" TEXT NOT NULL,
    "buyerName" TEXT NOT NULL,
    "buyerPhone" TEXT NOT NULL,
    "issueType" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "imageFilePath" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "adminNote" TEXT,
    "contactedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "delivery_disputes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "delivery_disputes_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "delivery_disputes_orderId_key" ON "delivery_disputes"("orderId");
CREATE INDEX "delivery_disputes_status_createdAt_idx" ON "delivery_disputes"("status", "createdAt");
CREATE INDEX "delivery_disputes_buyerId_idx" ON "delivery_disputes"("buyerId");

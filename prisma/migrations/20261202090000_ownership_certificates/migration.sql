-- Feature 5 — auto-issued ownership/authenticity cards.
-- Created by the server the moment a payment succeeds; pre-filled with the
-- buyer's data + the exact artwork so the downloadable PDF certificate is
-- personalized without any manual input.
CREATE TABLE "ownership_certificates" (
    "id" TEXT NOT NULL,
    "serialCode" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "artworkId" TEXT NOT NULL,
    "buyerId" TEXT,
    "buyerName" TEXT NOT NULL,
    "buyerPhone" TEXT NOT NULL,
    "buyerCity" TEXT,
    "hologramCode" TEXT,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ownership_certificates_pkey" PRIMARY KEY ("id")
);

-- One card per purchased artwork per order (idempotent re-issuance guard)
CREATE UNIQUE INDEX "ownership_certificates_orderId_artworkId_key" ON "ownership_certificates"("orderId", "artworkId");
CREATE UNIQUE INDEX "ownership_certificates_serialCode_key" ON "ownership_certificates"("serialCode");

-- Order lookup (buyer's orders list renders the cards per order)
CREATE INDEX "ownership_certificates_orderId_idx" ON "ownership_certificates"("orderId");
-- Artwork lookup (public verification cross-checks)
CREATE INDEX "ownership_certificates_artworkId_idx" ON "ownership_certificates"("artworkId");

-- Foreign keys: cascade with the order (a cancelled/removed order has no cards)
ALTER TABLE "ownership_certificates" ADD CONSTRAINT "ownership_certificates_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ownership_certificates" ADD CONSTRAINT "ownership_certificates_artworkId_fkey" FOREIGN KEY ("artworkId") REFERENCES "artworks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

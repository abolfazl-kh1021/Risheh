-- In-site notifications: event feed for the admin panel and artisan dashboards.
-- Every site event (order paid, review, registration, decisions, settlements…)
-- is written here for the ADMIN audience or for a specific artisan (SELLER).
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "sellerId" TEXT,
    "icon" TEXT NOT NULL DEFAULT 'notifications',
    "title" TEXT NOT NULL,
    "body" TEXT,
    "linkView" TEXT,
    "linkParam" TEXT,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- Feed index: ordered listing per audience/recipient + unread badge lookups
CREATE INDEX "notifications_audience_sellerId_read_idx" ON "notifications"("audience", "sellerId", "read");

-- Time-ordered feed index
CREATE INDEX "notifications_createdAt_idx" ON "notifications"("createdAt");

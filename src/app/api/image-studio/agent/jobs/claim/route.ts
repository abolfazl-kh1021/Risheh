import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateImageStudioAgent } from "@/lib/image-studio/agent-auth";
import { createImageKitSignedUrl } from "@/lib/image-studio/imagekit";

export const runtime = "nodejs";

const LEASE_MINUTES = 30;
const MAX_ATTEMPTS = 3;

export async function POST(req: NextRequest) {
  const agentId = authenticateImageStudioAgent(req);
  if (!agentId) return NextResponse.json({ ok: false, error: "Unauthorized agent." }, { status: 401 });

  const now = new Date();
  const expiredBefore = new Date(now.getTime() - LEASE_MINUTES * 60_000);

  await db.imageStudioAsset.updateMany({
    where: {
      status: "PROCESSING",
      claimedAt: { lt: expiredBefore },
      processingAttempts: { gte: MAX_ATTEMPTS },
    },
    data: {
      status: "FAILED",
      agentId: null,
      claimedAt: null,
      errorMessage: "برنامه پردازش محلی در مهلت مقرر تکمیل نشد؛ تصویر برای بررسی مدیر در دسترس است.",
    },
  });

  const candidate = await db.imageStudioAsset.findFirst({
    where: {
      OR: [
        { status: "QUEUED" },
        { status: "PROCESSING", claimedAt: { lt: expiredBefore } },
      ],
      processingAttempts: { lt: MAX_ATTEMPTS },
      originalFilePath: { not: null },
    },
    orderBy: [{ createdAt: "asc" }],
  });

  if (!candidate || !candidate.originalFilePath) {
    return NextResponse.json({ ok: true, job: null }, { headers: { "Cache-Control": "no-store" } });
  }

  const claimWhere = candidate.status === "QUEUED"
    ? { id: candidate.id, status: "QUEUED" }
    : { id: candidate.id, status: "PROCESSING", claimedAt: { lt: expiredBefore } };

  const claimed = await db.imageStudioAsset.updateMany({
    where: { ...claimWhere, processingAttempts: candidate.processingAttempts },
    data: {
      status: "PROCESSING",
      agentId,
      claimedAt: now,
      processingAttempts: { increment: 1 },
      errorMessage: null,
    },
  });

  if (claimed.count !== 1) {
    return NextResponse.json({ ok: true, job: null }, { headers: { "Cache-Control": "no-store" } });
  }

  try {
    const sourceUrl = createImageKitSignedUrl(candidate.originalFilePath, 3600);
    return NextResponse.json({
      ok: true,
      job: {
        assetId: candidate.id,
        contentType: candidate.contentType,
        originalBytes: candidate.originalBytes,
        sourceUrl,
        attempt: candidate.processingAttempts + 1,
      },
      leaseMinutes: LEASE_MINUTES,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    await db.imageStudioAsset.updateMany({
      where: { id: candidate.id, status: "PROCESSING", agentId },
      data: { status: "FAILED", agentId: null, claimedAt: null, errorMessage: "ساخت لینک امن تصویر اصلی ناموفق بود." },
    });
    console.error("[image-studio] local agent could not sign source URL:", error);
    return NextResponse.json({ ok: false, error: "ساخت لینک امن تصویر ناموفق بود." }, { status: 503 });
  }
}

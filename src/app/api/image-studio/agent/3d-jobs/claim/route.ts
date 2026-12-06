import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateImageStudioAgent } from "@/lib/image-studio/agent-auth";

export const runtime = "nodejs";
const LEASE_MINUTES = 30;
const MAX_ATTEMPTS = 3;

export async function POST(req: NextRequest) {
  const agentId = authenticateImageStudioAgent(req);
  if (!agentId) return NextResponse.json({ ok: false, error: "Unauthorized agent." }, { status: 401 });

  const now = new Date();
  const expiredBefore = new Date(now.getTime() - LEASE_MINUTES * 60_000);

  await db.product3DModel.updateMany({
    where: {
      generationMethod: "IMAGE_TO_3D",
      status: "PROCESSING",
      generationClaimedAt: { lt: expiredBefore },
      generationAttempts: { gte: MAX_ATTEMPTS },
    },
    data: {
      status: "FAILED",
      generationAgentId: null,
      generationClaimedAt: null,
      generationError: "برنامهٔ پردازش در مهلت مقرر تکمیل نشد؛ مدیر می‌تواند دوباره تلاش کند.",
      generationStage: "پردازش ناموفق",
    },
  });

  const candidate = await db.product3DModel.findFirst({
    where: {
      generationMethod: "IMAGE_TO_3D",
      OR: [
        { status: "PENDING" },
        { status: "PROCESSING", generationClaimedAt: { lt: expiredBefore } },
      ],
      generationAttempts: { lt: MAX_ATTEMPTS },
      previewUrl: { not: null },
    },
    orderBy: { createdAt: "asc" },
  });

  if (!candidate) {
    return NextResponse.json({ ok: true, job: null }, { headers: { "Cache-Control": "no-store" } });
  }

  const claimWhere = candidate.status === "PENDING"
    ? { id: candidate.id, status: "PENDING" }
    : { id: candidate.id, status: "PROCESSING", generationClaimedAt: candidate.generationClaimedAt };

  const claimed = await db.product3DModel.updateMany({
    where: { ...claimWhere, generationAttempts: candidate.generationAttempts },
    data: {
      status: "PROCESSING",
      generationAgentId: agentId,
      generationClaimedAt: now,
      generationAttempts: { increment: 1 },
      generationProgress: 3,
      generationStage: "Notebook خصوصی Colab کار را دریافت کرد",
      generationError: null,
    },
  });

  if (claimed.count !== 1) {
    return NextResponse.json({ ok: true, job: null }, { headers: { "Cache-Control": "no-store" } });
  }

  return NextResponse.json({
    ok: true,
    job: {
      modelId: candidate.id,
      sourceUrl: req.nextUrl.origin + "/api/image-studio/agent/3d-jobs/" + candidate.id + "/source",
      attempt: candidate.generationAttempts + 1,
      provider: "stabilityai/stable-fast-3d",
    },
    leaseMinutes: LEASE_MINUTES,
  }, { headers: { "Cache-Control": "no-store" } });
}

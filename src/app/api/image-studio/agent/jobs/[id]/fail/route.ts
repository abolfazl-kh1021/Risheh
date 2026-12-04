import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateImageStudioAgent } from "@/lib/image-studio/agent-auth";

export const runtime = "nodejs";

const MAX_ATTEMPTS = 3;

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const agentId = authenticateImageStudioAgent(req);
  if (!agentId) return NextResponse.json({ ok: false, error: "Unauthorized agent." }, { status: 401 });
  const { id } = await context.params;
  let body: { error?: string };
  try { body = await req.json(); } catch { body = {}; }
  const message = (body.error || "پردازش تصویر روی رایانه محلی ناموفق بود.").slice(0, 900);

  const asset = await db.imageStudioAsset.findFirst({
    where: { id, status: "PROCESSING", agentId },
    select: { id: true, processingAttempts: true },
  });
  if (!asset) return NextResponse.json({ ok: false, error: "این کار دیگر در اختیار این برنامه نیست." }, { status: 409 });

  const exhausted = asset.processingAttempts >= MAX_ATTEMPTS;
  const updated = await db.imageStudioAsset.updateMany({
    where: { id, status: "PROCESSING", agentId, processingAttempts: asset.processingAttempts },
    data: {
      status: exhausted ? "FAILED" : "QUEUED",
      agentId: null,
      claimedAt: null,
      errorMessage: exhausted ? message : null,
    },
  });
  if (updated.count !== 1) return NextResponse.json({ ok: false, error: "وضعیت تصویر در حین ثبت خطا تغییر کرد." }, { status: 409 });
  return NextResponse.json({
    ok: true,
    status: exhausted ? "FAILED" : "QUEUED",
    attemptsRemaining: Math.max(0, MAX_ATTEMPTS - asset.processingAttempts),
  });
}

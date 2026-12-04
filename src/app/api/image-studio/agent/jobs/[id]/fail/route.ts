import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateImageStudioAgent } from "@/lib/image-studio/agent-auth";

export const runtime = "nodejs";

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const agentId = authenticateImageStudioAgent(req);
  if (!agentId) return NextResponse.json({ ok: false, error: "Unauthorized agent." }, { status: 401 });
  const { id } = await context.params;
  let body: { error?: string };
  try { body = await req.json(); } catch { body = {}; }
  const message = (body.error || "پردازش تصویر روی رایانه محلی ناموفق بود.").slice(0, 900);
  const updated = await db.imageStudioAsset.updateMany({
    where: { id, status: "PROCESSING", agentId },
    data: { status: "FAILED", agentId: null, claimedAt: null, errorMessage: message },
  });
  if (updated.count !== 1) return NextResponse.json({ ok: false, error: "این کار دیگر در اختیار این برنامه نیست." }, { status: 409 });
  return NextResponse.json({ ok: true });
}

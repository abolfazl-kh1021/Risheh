import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateImageStudioAgent } from "@/lib/image-studio/agent-auth";

export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const agentId = authenticateImageStudioAgent(req);
  if (!agentId) return NextResponse.json({ ok: false, error: "Unauthorized agent." }, { status: 401 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null) as { error?: string } | null;
  const message = body?.error?.trim().slice(0, 1000) || "تولید مدل سه‌بعدی ناموفق بود.";
  const updated = await db.product3DModel.updateMany({
    where: { id, status: "PROCESSING", generationMethod: "IMAGE_TO_3D", generationAgentId: agentId },
    data: {
      status: "FAILED",
      generationError: message,
      generationStage: "پردازش ناموفق",
      generationAgentId: null,
      generationClaimedAt: null,
    },
  });
  if (updated.count !== 1) return NextResponse.json({ ok: false, error: "این کار دیگر در اختیار این برنامه نیست." }, { status: 409 });
  return NextResponse.json({ ok: true, status: "FAILED" });
}

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateImageStudioAgent } from "@/lib/image-studio/agent-auth";

export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const agentId = authenticateImageStudioAgent(req);
  if (!agentId) return NextResponse.json({ ok: false, error: "Unauthorized agent." }, { status: 401 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null) as { progress?: number; stage?: string } | null;
  if (!body || !Number.isFinite(body.progress) || typeof body.stage !== "string") {
    return NextResponse.json({ ok: false, error: "اطلاعات پیشرفت معتبر نیست." }, { status: 400 });
  }
  const progress = Math.max(0, Math.min(98, Math.floor(body.progress!)));
  const updated = await db.product3DModel.updateMany({
    where: { id, status: "PROCESSING", generationMethod: "IMAGE_TO_3D", generationAgentId: agentId },
    data: {
      generationProgress: progress,
      generationStage: body.stage.trim().slice(0, 240) || "در حال پردازش",
      generationClaimedAt: new Date(),
    },
  });
  if (updated.count !== 1) return NextResponse.json({ ok: false, error: "این کار دیگر در اختیار این برنامه نیست." }, { status: 409 });
  return NextResponse.json({ ok: true });
}

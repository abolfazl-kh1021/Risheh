import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateImageStudioAgent } from "@/lib/image-studio/agent-auth";

export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const agentId = authenticateImageStudioAgent(req);
  if (!agentId) return NextResponse.json({ ok: false, error: "Unauthorized agent." }, { status: 401 });
  const { id } = await ctx.params;
  const updated = await db.product3DModel.updateMany({
    where: { id, status: "PROCESSING", generationMethod: "IMAGE_TO_3D", generationAgentId: agentId },
    data: { generationClaimedAt: new Date() },
  });
  if (updated.count !== 1) return NextResponse.json({ ok: false, error: "این کار دیگر در اختیار این برنامه نیست." }, { status: 409 });
  return NextResponse.json({ ok: true });
}

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateImageStudioAgent } from "@/lib/image-studio/agent-auth";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const agentId = authenticateImageStudioAgent(req);
  if (!agentId) return NextResponse.json({ ok: false, error: "Unauthorized agent." }, { status: 401 });
  const queuedCount = await db.imageStudioAsset.count({ where: { status: "QUEUED" } });
  const processingCount = await db.imageStudioAsset.count({ where: { status: "PROCESSING" } });
  const queued3DCount = await db.product3DModel.count({ where: { generationMethod: "IMAGE_TO_3D", status: "PENDING" } });
  const processing3DCount = await db.product3DModel.count({ where: { generationMethod: "IMAGE_TO_3D", status: "PROCESSING" } });
  return NextResponse.json({
    ok: true,
    agentId,
    queuedCount,
    processingCount,
    queued3DCount,
    processing3DCount,
    serverTime: new Date().toISOString(),
  }, { headers: { "Cache-Control": "no-store" } });
}

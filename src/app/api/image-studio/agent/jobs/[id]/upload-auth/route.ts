import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateImageStudioAgent } from "@/lib/image-studio/agent-auth";
import { createImageKitUploadAuth } from "@/lib/image-studio/imagekit";

export const runtime = "nodejs";

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const agentId = authenticateImageStudioAgent(req);
  if (!agentId) return NextResponse.json({ ok: false, error: "Unauthorized agent." }, { status: 401 });
  const { id } = await context.params;
  const asset = await db.imageStudioAsset.findFirst({
    where: { id, status: "PROCESSING", agentId },
    select: { id: true },
  });
  if (!asset) return NextResponse.json({ ok: false, error: "این کار در اختیار این برنامه نیست." }, { status: 409 });

  try {
    return NextResponse.json({
      ok: true,
      ...createImageKitUploadAuth(600),
      folder: "/risheh/processed/" + id,
      fileName: id + "-studio-" + Date.now() + ".webp",
      isPrivateFile: true,
      uploadUrl: "https://upload.imagekit.io/api/v1/files/upload",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[image-studio] could not sign local output upload:", error);
    return NextResponse.json({ ok: false, error: "ساخت مجوز موقت آپلود خروجی ناموفق بود." }, { status: 503 });
  }
}

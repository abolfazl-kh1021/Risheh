import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateImageStudioAgent } from "@/lib/image-studio/agent-auth";
import { createImageKitUploadAuth } from "@/lib/image-studio/imagekit";

export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const agentId = authenticateImageStudioAgent(req);
  if (!agentId) return NextResponse.json({ ok: false, error: "Unauthorized agent." }, { status: 401 });
  const { id } = await ctx.params;
  const model = await db.product3DModel.findFirst({
    where: { id, status: "PROCESSING", generationMethod: "IMAGE_TO_3D", generationAgentId: agentId },
    select: { id: true, productId: true },
  });
  if (!model) return NextResponse.json({ ok: false, error: "این کار دیگر در اختیار این برنامه نیست." }, { status: 409 });

  try {
    return NextResponse.json({
      ok: true,
      ...createImageKitUploadAuth(600),
      folder: "/risheh/3d-models/" + model.productId,
      fileName: model.id + ".glb",
      fileType: "non-image",
      isPrivateFile: true,
      uploadUrl: "https://upload.imagekit.io/api/v1/files/upload",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[3d] could not sign GLB upload:", error);
    return NextResponse.json({ ok: false, error: "ساخت مجوز موقت آپلود مدل ناموفق بود." }, { status: 503 });
  }
}

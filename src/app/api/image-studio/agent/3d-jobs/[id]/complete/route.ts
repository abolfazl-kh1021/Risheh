import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateImageStudioAgent } from "@/lib/image-studio/agent-auth";
import { assertPrivateImageKitGlb, fetchImageKitFileDetails } from "@/lib/image-studio/imagekit";

export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const agentId = authenticateImageStudioAgent(req);
  if (!agentId) return NextResponse.json({ ok: false, error: "Unauthorized agent." }, { status: 401 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null) as {
    fileId?: string;
    metadata?: Record<string, unknown>;
  } | null;
  if (!body?.fileId) return NextResponse.json({ ok: false, error: "شناسهٔ فایل GLB ارسال نشده است." }, { status: 400 });

  const model = await db.product3DModel.findFirst({
    where: { id, status: "PROCESSING", generationMethod: "IMAGE_TO_3D", generationAgentId: agentId },
    select: { id: true, productId: true },
  });
  if (!model) return NextResponse.json({ ok: false, error: "این کار دیگر در اختیار این برنامه نیست." }, { status: 409 });

  try {
    const details = await fetchImageKitFileDetails(body.fileId);
    const verified = assertPrivateImageKitGlb(details, "/risheh/3d-models/" + model.productId);
    const incoming = body.metadata && typeof body.metadata === "object" ? body.metadata : {};
    const allowed = {
      provider: "stabilityai/stable-fast-3d",
      providerUrl: "https://github.com/Stability-AI/stable-fast-3d",
      modelVersion: String(incoming.modelVersion || "Stable Fast 3D").slice(0, 80),
      modelFormat: "glb",
      inputBytes: Number(incoming.inputBytes || 0),
      outputBytes: verified.size,
      backgroundRemovedByProvider: Boolean(incoming.backgroundRemovedByProvider),
      textureSize: Number(incoming.textureSize || 1024),
      foregroundRatio: Number(incoming.foregroundRatio || 0.85),
      generationSeconds: Number(incoming.generationSeconds || 0),
      executionMode: incoming.executionMode === "google-colab-local-gpu" ? "google-colab-local-gpu" : "windows-agent",
      verifiedAt: new Date().toISOString(),
    };
    const updated = await db.product3DModel.updateMany({
      where: { id, status: "PROCESSING", generationMethod: "IMAGE_TO_3D", generationAgentId: agentId },
      data: {
        modelUrl: verified.filePath,
        modelFileId: verified.fileId,
        status: "READY_FOR_REVIEW",
        generationProgress: 100,
        generationStage: "مدل واقعی آمادهٔ بازبینی مدیر است",
        generationError: null,
        generationProvider: "stabilityai/stable-fast-3d",
        generationAgentId: null,
        generationClaimedAt: null,
        metadata: JSON.stringify({ ...allowed, filePath: verified.filePath, fileId: verified.fileId, fileSize: verified.size }),
      },
    });
    if (updated.count !== 1) return NextResponse.json({ ok: false, error: "وضعیت مدل هنگام ثبت خروجی تغییر کرده است." }, { status: 409 });
    return NextResponse.json({ ok: true, status: "READY_FOR_REVIEW", fileSize: verified.size });
  } catch (error) {
    console.error("[3d] uploaded GLB failed verification:", error);
    return NextResponse.json({
      ok: false,
      error: error instanceof Error ? error.message : "بررسی فایل GLB آپلودشده ناموفق بود.",
    }, { status: 422 });
  }
}

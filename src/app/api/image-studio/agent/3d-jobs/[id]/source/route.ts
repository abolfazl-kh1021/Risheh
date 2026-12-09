import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateImageStudioAgent } from "@/lib/image-studio/agent-auth";
import { detectProductImageMime, loadProductImage } from "@/lib/3d/imageSource";

export const runtime = "nodejs";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const agentId = authenticateImageStudioAgent(req);
  if (!agentId) return NextResponse.json({ ok: false, error: "Unauthorized agent." }, { status: 401 });
  const { id } = await ctx.params;
  const model = await db.product3DModel.findFirst({
    where: { id, status: "PROCESSING", generationMethod: "IMAGE_TO_3D", generationAgentId: agentId },
    select: { previewUrl: true },
  });
  if (!model?.previewUrl) {
    return NextResponse.json({ ok: false, error: "این کار دیگر در اختیار این برنامه نیست." }, { status: 409 });
  }
  try {
    const bytes = await loadProductImage(model.previewUrl, req.nextUrl.origin);
    const contentType = detectProductImageMime(bytes);
    if (!contentType) {
      return NextResponse.json({
        ok: false,
        error: "منبع انتخاب‌شده به‌جای JPEG، PNG یا WebP تصویر معتبری برنگرداند. مسیر تصویر محصول و VERCEL_AUTOMATION_BYPASS در Preview را بررسی کنید.",
      }, { status: 422 });
    }
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(bytes.length),
        "Cache-Control": "no-store",
        "Content-Disposition": 'attachment; filename="risheh-product-source"',
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("[3d] source image fetch failed:", error);
    return NextResponse.json({
      ok: false,
      error: error instanceof Error ? error.message : "دریافت تصویر ورودی ناموفق بود.",
    }, { status: 422 });
  }
}

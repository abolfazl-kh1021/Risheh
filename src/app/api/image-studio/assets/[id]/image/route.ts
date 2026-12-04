import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { createImageKitSignedUrl } from "@/lib/image-studio/imagekit";

export const runtime = "nodejs";

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const asset = await db.imageStudioAsset.findUnique({ where: { id } });
  if (!asset) return NextResponse.json({ ok: false, error: "تصویر پیدا نشد." }, { status: 404 });

  const user = await getCurrentUser();
  const isOwner = user?.id === asset.uploaderId;
  const isAdmin = user?.role === "ADMIN";
  if (asset.status !== "APPROVED" && !isOwner && !isAdmin) {
    return NextResponse.json({ ok: false, error: "این تصویر هنوز برای نمایش عمومی تایید نشده است." }, { status: 403 });
  }

  const requestedVariant = req.nextUrl.searchParams.get("variant");
  const variant = isAdmin || isOwner
    ? (
        requestedVariant === "original" || requestedVariant === "processed"
          ? requestedVariant
          : asset.status === "READY_FOR_REVIEW" || asset.status === "APPROVED"
            ? asset.selectedVariant.toLowerCase()
            : "original"
      )
    : asset.selectedVariant.toLowerCase();

  const filePath = variant === "original" ? asset.originalFilePath : asset.processedFilePath;
  if (!filePath) {
    return NextResponse.json({ ok: false, error: "نسخه درخواستی تصویر هنوز آماده نیست." }, { status: 404 });
  }
  try {
    const signed = createImageKitSignedUrl(filePath, 3600);
    return NextResponse.redirect(signed, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch (error) {
    console.error("[image-studio] ImageKit signed URL generation failed:", error);
    return NextResponse.json({ ok: false, error: "دریافت تصویر موقتاً ممکن نیست." }, { status: 503 });
  }
}

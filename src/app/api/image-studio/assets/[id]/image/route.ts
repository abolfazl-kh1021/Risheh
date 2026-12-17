import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { createImageKitSignedUrl } from "@/lib/image-studio/imagekit";
import { getStudioBinaryStream } from "@/lib/studio-binary-storage";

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

  const fileId = variant === "original" ? asset.originalFileId : asset.processedFileId;
  if (!fileId) return NextResponse.json({ ok: false, error: "نسخه درخواستی تصویر هنوز آماده نیست." }, { status: 404 });

  // New uploads and processed outputs are served from Risheh's own database
  // storage. Legacy ImageKit files remain readable during the migration period.
  const stored = await db.studioBinaryAsset.findUnique({
    where: { id: fileId },
    select: { contentType: true, fileName: true, byteSize: true, data: true, blobPathname: true },
  });
  if (stored) {
    try {
      const stream = await getStudioBinaryStream(stored);
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": stored.contentType,
          "Content-Length": String(stored.byteSize),
          "Content-Disposition": 'inline; filename="' + stored.fileName.replace(/["\\\\]/g, "") + '"',
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error) {
      console.error("[image-studio] private blob read failed:", error);
      return NextResponse.json({ ok: false, error: "دریافت تصویر از فضای خصوصی ریشه ناموفق بود." }, { status: 502 });
    }
  }

  const legacyPath = variant === "original" ? asset.originalFilePath : asset.processedFilePath;
  if (!legacyPath) return NextResponse.json({ ok: false, error: "فایل تصویر پیدا نشد." }, { status: 404 });
  try {
    const signed = createImageKitSignedUrl(legacyPath, 3600);
    return NextResponse.redirect(signed, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch (error) {
    console.error("[image-studio] legacy ImageKit URL generation failed:", error);
    return NextResponse.json({ ok: false, error: "دریافت تصویر موقتاً ممکن نیست." }, { status: 503 });
  }
}

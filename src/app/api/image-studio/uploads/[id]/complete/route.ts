import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { assertPrivateImageKitImage, fetchImageKitFileDetails } from "@/lib/image-studio/imagekit";

export const runtime = "nodejs";

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "ARTISAN" && user.role !== "ADMIN")) {
    return NextResponse.json({ ok: false, error: "دسترسی لازم است." }, { status: 403 });
  }
  const { id } = await context.params;
  const asset = await db.imageStudioAsset.findUnique({ where: { id } });
  if (!asset || (asset.uploaderId !== user.id && user.role !== "ADMIN")) {
    return NextResponse.json({ ok: false, error: "تصویر پیدا نشد." }, { status: 404 });
  }
  if (asset.status !== "UPLOADING") {
    return NextResponse.json({ ok: true, status: asset.status, imagePath: "/api/image-studio/assets/" + id + "/image" });
  }

  let body: { fileId?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "درخواست نامعتبر است." }, { status: 400 }); }
  if (!body.fileId) return NextResponse.json({ ok: false, error: "شناسه فایل آپلودشده به ImageKit ارسال نشده است." }, { status: 400 });

  const ext = EXT_BY_MIME[asset.contentType];
  if (!ext) return NextResponse.json({ ok: false, error: "نوع فایل ذخیره‌شده معتبر نیست." }, { status: 415 });
  const expectedFolder = "/risheh/originals/" + asset.uploaderId;
  const expectedPath = expectedFolder + "/" + id + "-original." + ext;

  try {
    const details = await fetchImageKitFileDetails(body.fileId);
    const verified = assertPrivateImageKitImage(details, expectedFolder);
    if (verified.filePath !== expectedPath) {
      return NextResponse.json({ ok: false, error: "مسیر فایل در ImageKit با این درخواست مطابقت ندارد." }, { status: 422 });
    }
    const updated = await db.imageStudioAsset.updateMany({
      where: { id, uploaderId: user.id, status: "UPLOADING" },
      data: {
        originalFileId: verified.fileId,
        originalFilePath: verified.filePath,
        originalBytes: verified.size,
        status: "QUEUED",
        errorMessage: null,
      },
    });
    if (updated.count !== 1) {
      const current = await db.imageStudioAsset.findUnique({ where: { id }, select: { status: true } });
      return NextResponse.json({ ok: true, status: current?.status || "QUEUED" });
    }
    return NextResponse.json({
      ok: true,
      status: "QUEUED",
      imagePath: "/api/image-studio/assets/" + id + "/image",
    });
  } catch (error) {
    console.error("[image-studio] ImageKit upload verification failed:", error);
    return NextResponse.json({
      ok: false,
      error: error instanceof Error ? error.message : "تأیید آپلود ImageKit ناموفق بود.",
    }, { status: 422 });
  }
}

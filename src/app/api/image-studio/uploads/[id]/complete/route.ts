import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { enqueueImageProcessing } from "@/lib/image-studio/queue";
import { presignR2Url } from "@/lib/image-studio/storage";

export const runtime = "nodejs";

export async function POST(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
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

  try {
    const head = await fetch(presignR2Url("HEAD", asset.originalKey, 120), { method: "HEAD", cache: "no-store" });
    if (!head.ok) return NextResponse.json({ ok: false, error: "فایل هنوز به‌طور کامل به فضای ذخیره‌سازی نرسیده است." }, { status: 409 });
    const actualSize = Number(head.headers.get("content-length") || 0);
    if (!actualSize || actualSize > 15 * 1024 * 1024) {
      return NextResponse.json({ ok: false, error: "حجم تصویر معتبر نیست." }, { status: 413 });
    }

    // Atomically claim the UPLOADING asset so two concurrent completion
    // callbacks cannot enqueue the same image twice.
    const claimed = await db.imageStudioAsset.updateMany({
      where: { id, status: "UPLOADING" },
      data: { status: "QUEUED", originalBytes: actualSize, errorMessage: null },
    });
    if (claimed.count === 0) {
      const current = await db.imageStudioAsset.findUnique({ where: { id }, select: { status: true } });
      return NextResponse.json({ ok: true, status: current?.status || "QUEUED" });
    }
    try {
      if (!asset.processedKey) throw new Error("Processed image key is missing.");
      await enqueueImageProcessing({
        id: asset.id,
        originalKey: asset.originalKey,
        processedKey: asset.processedKey,
        contentType: asset.contentType,
      });
    } catch (queueError) {
      await db.imageStudioAsset.updateMany({
        where: { id, status: "QUEUED" },
        data: { status: "FAILED", errorMessage: "صف پردازش در دسترس نیست؛ دوباره تلاش کنید." },
      });
      throw queueError;
    }
    return NextResponse.json({ ok: true, status: "QUEUED", imagePath: "/api/image-studio/assets/" + id + "/image" });
  } catch (error) {
    console.error("[image-studio] queue submission failed:", error);
    return NextResponse.json({ ok: false, error: "ثبت تصویر در صف پردازش ناموفق بود. تنظیمات Redis را بررسی کنید." }, { status: 503 });
  }
}

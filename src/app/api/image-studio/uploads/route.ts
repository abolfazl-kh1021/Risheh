import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { getCurrentUser, rateLimit } from "@/lib/session";
import { createImageKitUploadAuth } from "@/lib/image-studio/imagekit";

export const runtime = "nodejs";

const MAX_BYTES = 15 * 1024 * 1024;
const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "ARTISAN" && user.role !== "ADMIN")) {
    return NextResponse.json({ ok: false, error: "بارگذاری تصویر فقط برای استادکاران فعال است." }, { status: 403 });
  }
  if (!rateLimit("image-studio:" + user.id, 40, 300_000)) {
    return NextResponse.json({ ok: false, error: "تعداد بارگذاری‌ها بیش از حد مجاز است." }, { status: 429 });
  }

  let body: { contentType?: string; size?: number };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "درخواست نامعتبر است." }, { status: 400 }); }
  const contentType = body.contentType || "";
  const size = Number(body.size);
  const extension = MIME_EXT[contentType];
  if (!extension) return NextResponse.json({ ok: false, error: "فقط JPG، PNG و WebP مجاز است." }, { status: 415 });
  if (!Number.isInteger(size) || size <= 0 || size > MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "حجم هر تصویر باید حداکثر ۱۵ مگابایت باشد." }, { status: 413 });
  }

  const id = randomUUID();
  const folder = "/risheh/originals/" + user.id;
  const fileName = id + "-original." + extension;
  try {
    const auth = createImageKitUploadAuth(600);
    await db.imageStudioAsset.create({
      data: {
        id,
        uploaderId: user.id,
        originalFilePath: null,
        originalFileId: null,
        processedFilePath: null,
        processedFileId: null,
        contentType,
        originalBytes: size,
        status: "UPLOADING",
      },
    });
    return NextResponse.json({
      ok: true,
      assetId: id,
      ...auth,
      folder,
      fileName,
      isPrivateFile: true,
      uploadUrl: "https://upload.imagekit.io/api/v1/files/upload",
      imagePath: "/api/image-studio/assets/" + id + "/image",
      expiresIn: 600,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    await db.imageStudioAsset.deleteMany({ where: { id } }).catch(() => undefined);
    console.error("[image-studio] could not create ImageKit upload authorization:", error);
    return NextResponse.json({ ok: false, error: "ساخت مجوز موقت آپلود به ImageKit ناموفق بود؛ تنظیمات را بررسی کنید." }, { status: 503 });
  }
}

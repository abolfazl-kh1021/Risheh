import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { getCurrentUser, rateLimit } from "@/lib/session";
import { createImageObjectKeys, presignR2Url } from "@/lib/image-studio/storage";

export const runtime = "nodejs";

const MAX_BYTES = 15 * 1024 * 1024;
const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "ARTISAN" && user.role !== "ADMIN")) {
    return NextResponse.json({ ok: false, error: "بارگذاری تصویر فقط برای استادکاران فعال است." }, { status: 403 });
  }
  if (!rateLimit("image-studio:" + user.id, 40, 300_000)) {
    return NextResponse.json({ ok: false, error: "تعداد بارگذاری‌ها بیش از حد مجاز است." }, { status: 429 });
  }

  let body: { contentType?: string; size?: number; fileName?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "درخواست نامعتبر است." }, { status: 400 }); }
  const contentType = body.contentType || "";
  const size = Number(body.size);
  const extension = MIME_EXT[contentType];
  if (!extension) return NextResponse.json({ ok: false, error: "فقط JPG، PNG، WebP و AVIF مجاز است." }, { status: 415 });
  if (!Number.isInteger(size) || size <= 0 || size > MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "حجم هر تصویر باید حداکثر ۱۵ مگابایت باشد." }, { status: 413 });
  }

  const id = randomUUID();
  const keys = createImageObjectKeys(user.id, id, extension);
  try {
    const uploadUrl = presignR2Url("PUT", keys.originalKey, 600);
    await db.imageStudioAsset.create({
      data: {
        id,
        uploaderId: user.id,
        originalKey: keys.originalKey,
        processedKey: keys.processedKey,
        contentType,
        originalBytes: size,
        status: "UPLOADING",
      },
    });
    return NextResponse.json({
      ok: true,
      assetId: id,
      uploadUrl,
      imagePath: "/api/image-studio/assets/" + id + "/image",
      expiresIn: 600,
    });
  } catch (error) {
    await db.imageStudioAsset.deleteMany({ where: { id } }).catch(() => undefined);
    console.error("[image-studio] could not create signed upload:", error);
    return NextResponse.json({ ok: false, error: "اتصال به فضای ذخیره‌سازی تصویر برقرار نشد؛ تنظیمات R2 را بررسی کنید." }, { status: 503 });
  }
}

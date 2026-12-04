import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import sharp from "sharp";
import { getCurrentUser, rateLimit } from "@/lib/session";

export const runtime = "nodejs";
export const maxDuration = 240;

/**
 * Smart image compression on upload (trust feature #1).
 *
 * - Accepts a single image (jpeg/png/webp/avif) up to 15 MB.
 * - Auto-rotates (EXIF), downscales to max 1600px on the long edge and
 *   re-encodes to WebP at quality 80 — the exact «فشرده‌سازی هوشمند» policy.
 * - The ORIGINAL file is stored OUTSIDE the web root (storage/private-uploads)
 *   and is never served; only the processed WebP is publicly reachable.
 */

const MAX_BYTES = 15 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
const MAX_EDGE = 1600;
const QUALITY = 80;

const PUBLIC_ROOT = path.join(process.cwd(), "public");
const PRIVATE_ROOT = path.join(process.cwd(), "storage", "private-uploads");

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "ابتدا وارد حساب خود شوید." }, { status: 401 });
  }
  if (user.role !== "ARTISAN" && user.role !== "ADMIN") {
    return NextResponse.json(
      { ok: false, error: "بارگذاری تصویر فقط برای استادکاران فعال است." },
      { status: 403 }
    );
  }
  if (!rateLimit(`upload:${user.id}`, 30, 300_000)) {
    return NextResponse.json(
      { ok: false, error: "تعداد بارگذاری‌ها بیش از حد مجاز است؛ بعداً تلاش کنید." },
      { status: 429 }
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "بدنه درخواست نامعتبر است." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ ok: false, error: "فایلی ارسال نشده است." }, { status: 400 });
  }
  if (!ALLOWED.has(file.type)) {
    return NextResponse.json(
      { ok: false, error: "قالب تصویر پشتیبانی نمی‌شود (JPG، PNG، WebP یا AVIF)." },
      { status: 415 }
    );
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { ok: false, error: "حجم فایل بیشتر از ۱۵ مگابایت است." },
      { status: 413 }
    );
  }

  const buf = Buffer.from(await file.arrayBuffer());
  try {
    let processed = await sharp(buf, { failOn: "error" })
      .rotate() // honor EXIF orientation
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: QUALITY })
      .toBuffer();

    // Optional private FastAPI service: preserve sharp output as a safe fallback.
    let aiProcessed = false;
    const studioUrl = process.env.IMAGE_STUDIO_URL;
    const studioToken = process.env.IMAGE_STUDIO_TOKEN;
    if (studioUrl && studioToken) {
      try {
        const payload = new FormData();
        payload.append("file", new Blob([buf], { type: file.type }), file.name || "upload");
        const response = await fetch(`${studioUrl.replace(/\/$/, "")}/v1/process`, {
          method: "POST",
          headers: { "X-Image-Studio-Token": studioToken },
          body: payload,
          signal: AbortSignal.timeout(180_000),
        });
        if (response.ok && response.headers.get("content-type")?.includes("image/webp")) {
          const candidate = Buffer.from(await response.arrayBuffer());
          if (candidate.length > 0 && candidate.length <= 15 * 1024 * 1024) {
            processed = candidate;
            aiProcessed = true;
          }
        } else {
          console.warn("[upload] Image Studio returned", response.status);
        }
      } catch (studioError) {
        console.warn("[upload] Image Studio unavailable; using sharp fallback:", studioError);
      }
    }

    const id = randomUUID();
    const ext = EXT_BY_MIME[file.type] ?? "bin";

    // 1) Original → private storage (never web-accessible)
    await mkdir(PRIVATE_ROOT, { recursive: true });
    await writeFile(path.join(PRIVATE_ROOT, `${id}.${ext}`), buf);

    // 2) Processed WebP → public uploads
    const relPublic = path.join("uploads", `${id}.webp`);
    await mkdir(path.join(PUBLIC_ROOT, "uploads"), { recursive: true });
    await writeFile(path.join(PUBLIC_ROOT, relPublic), processed);

    return NextResponse.json({
      ok: true,
      path: `/${relPublic.replace(/\\/g, "/")}`,
      bytes: processed.length,
      originalBytes: file.size,
      aiProcessed,
      message: aiProcessed
        ? "تصویر با پس‌زمینه استودیویی آماده شد؛ نسخه اصلی در فضای خصوصی نگهداری می‌شود."
        : "تصویر به WebP فشرده شد؛ سرویس هوشمند در دسترس نبود و نسخه اصلی در فضای خصوصی نگهداری می‌شود.",
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: "پردازش تصویر ناموفق بود؛ فایل دیگری را امتحان کنید." },
      { status: 422 }
    );
  }
}

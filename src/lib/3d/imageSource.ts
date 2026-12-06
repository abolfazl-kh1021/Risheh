import { promises as fs } from "fs";
import path from "path";
import { db } from "@/lib/db";
import { createImageKitSignedUrl } from "@/lib/image-studio/imagekit";

/**
 * Server-side loader for the product images that admins pick in the 3D studio.
 * Only the three shapes the artwork actions already accept are supported;
 * arbitrary absolute URLs are rejected on purpose (no SSRF surface).
 */
const MAX_BYTES = 25 * 1024 * 1024;
const PUBLIC_DIR = path.join(process.cwd(), "public");

async function fetchBytes(url: string): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), cache: "no-store" });
  if (!res.ok) throw new Error("دریافت تصویر محصول ناموفق بود (HTTP " + res.status + ").");
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length || buf.length > MAX_BYTES) throw new Error("اندازه تصویر محصول معتبر نیست.");
  return buf;
}

export async function loadProductImage(src: string, origin?: string): Promise<Buffer> {
  const clean = src.split("?")[0];

  // Product catalog images can be absolute ImageKit URLs. Only allow the
  // configured ImageKit host, never arbitrary remote URLs (SSRF protection).
  if (src.startsWith("https://")) {
    const endpoint = process.env.IMAGEKIT_URL_ENDPOINT;
    if (!endpoint) throw new Error("ImageKit برای دریافت تصویر محصول پیکربندی نشده است.");
    const allowedHost = new URL(endpoint).host.toLowerCase();
    const parsed = new URL(src);
    if (parsed.protocol !== "https:" || parsed.host.toLowerCase() !== allowedHost) {
      throw new Error("نشانی تصویر خارجی مجاز نیست؛ فقط فایل‌های ImageKit پشتیبانی می‌شوند.");
    }
    return fetchBytes(src);
  }
    }
    return fetchBytes(src);
  }

  if (clean.startsWith("/assets/img/") || clean.startsWith("/uploads/")) {
    const file = path.resolve(PUBLIC_DIR, "." + decodeURIComponent(clean));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) throw new Error("مسیر تصویر نامعتبر است.");
    try {
      const buf = await fs.readFile(file);
      if (buf.length && buf.length <= MAX_BYTES) return buf;
    } catch { /* not bundled with the function: fall back to the site's own CDN below */ }
    const base = origin || process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_URL ? "https://" + process.env.VERCEL_URL : "");
    if (!base) throw new Error("فایل تصویر محصول روی سرور پیدا نشد.");
    return fetchBytes(base.replace(/\/$/, "") + clean);
  }

  const studio = /^\/api\/image-studio\/assets\/([^/]+)\/image$/.exec(clean);
  if (studio) {
    const asset = await db.imageStudioAsset.findUnique({ where: { id: studio[1] } });
    if (!asset) throw new Error("تصویر آتلیه پیدا نشد.");
    const variant = asset.selectedVariant.toLowerCase();
    const filePath = variant === "original" ? asset.originalFilePath : asset.processedFilePath;
    if (!filePath) throw new Error("نسخه انتخاب‌شده تصویر هنوز آماده نیست.");
    return fetchBytes(createImageKitSignedUrl(filePath, 600));
  }

  throw new Error("نوع نشانی تصویر برای ساخت نمای سه‌بعدی پشتیبانی نمی‌شود.");
}

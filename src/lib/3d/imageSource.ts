import { promises as fs } from "fs";
import path from "path";
import { db } from "@/lib/db";
import { createImageKitSignedUrl } from "@/lib/image-studio/imagekit";

const MAX_BYTES = 25 * 1024 * 1024;
const PUBLIC_DIR = path.join(process.cwd(), "public");

async function fetchBytes(url: string): Promise<Buffer> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(20000),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error("دریافت تصویر محصول ناموفق بود (HTTP " + response.status + ").");
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_BYTES) {
    throw new Error("اندازه تصویر محصول معتبر نیست.");
  }
  return bytes;
}

/**
 * Load an image that the admin selected in the product gallery.
 * Supported sources:
 * - local /assets/img and /uploads paths;
 * - /api/image-studio/assets/:id/image private studio assets;
 * - HTTPS URLs hosted on the configured ImageKit endpoint only.
 *
 * Arbitrary remote hosts are rejected to prevent SSRF.
 */
export async function loadProductImage(src: string, origin?: string): Promise<Buffer> {
  if (typeof src !== "string" || !src.trim()) {
    throw new Error("نشانی تصویر محصول خالی است.");
  }

  const clean = src.split("?")[0];

  if (src.startsWith("https://")) {
    const endpoint = process.env.IMAGEKIT_URL_ENDPOINT;
    if (!endpoint) {
      throw new Error("ImageKit برای دریافت تصویر محصول پیکربندی نشده است.");
    }

    let allowedHost: string;
    let parsed: URL;
    try {
      allowedHost = new URL(endpoint).host.toLowerCase();
      parsed = new URL(src);
    } catch {
      throw new Error("نشانی تصویر محصول معتبر نیست.");
    }

    if (parsed.protocol !== "https:" || parsed.host.toLowerCase() !== allowedHost) {
      throw new Error("نشانی تصویر خارجی مجاز نیست؛ فقط فایل‌های ImageKit پشتیبانی می‌شوند.");
    }
    return fetchBytes(src);
  }

  if (clean.startsWith("/assets/img/") || clean.startsWith("/uploads/")) {
    const file = path.resolve(PUBLIC_DIR, "." + decodeURIComponent(clean));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) {
      throw new Error("مسیر تصویر نامعتبر است.");
    }

    try {
      const bytes = await fs.readFile(file);
      if (bytes.length && bytes.length <= MAX_BYTES) return bytes;
    } catch {
      // The file may not be bundled with the serverless function.
    }

    const base =
      origin ||
      process.env.NEXT_PUBLIC_SITE_URL ||
      (process.env.VERCEL_URL ? "https://" + process.env.VERCEL_URL : "");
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

  throw new Error("نوع نشانی تصویر برای ساخت مدل سه‌بعدی پشتیبانی نمی‌شود.");
}

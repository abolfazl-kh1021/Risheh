import { promises as fs } from "fs";
import path from "path";
import { db } from "@/lib/db";
import { createImageKitSignedUrl } from "@/lib/image-studio/imagekit";
import { readStudioBinaryBuffer } from "@/lib/studio-binary-storage";

const MAX_BYTES = 25 * 1024 * 1024;
const PUBLIC_DIR = path.join(process.cwd(), "public");

/** Detect the raster formats accepted by the artwork upload flow. */
export function detectProductImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function assertSupportedImage(bytes: Buffer, sourceLabel: string): Buffer {
  if (!bytes.length || bytes.length > MAX_BYTES) {
    throw new Error("اندازه تصویر محصول معتبر نیست یا از سقف ۲۵ مگابایت بیشتر است.");
  }
  if (!detectProductImageMime(bytes)) {
    const signature = bytes.subarray(0, 12).toString("hex");
    throw new Error(
      "منبع تصویر محصول به‌جای فایل JPEG/PNG/WebP داده دیگری برگرداند (" +
      sourceLabel + "; signature=" + (signature || "empty") + "). " +
      "اگر این درخواست روی Preview محافظت‌شده است، متغیر VERCEL_AUTOMATION_BYPASS باید در محیط Preview پروژه Vercel تنظیم شده باشد."
    );
  }
  return bytes;
}

async function fetchBytes(url: string, headers?: Record<string, string>): Promise<Buffer> {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(20000),
    cache: "no-store",
  });
  const contentType = response.headers.get("content-type") || "unknown";
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 180).replace(/\s+/g, " ");
    throw new Error("دریافت تصویر محصول ناموفق بود (HTTP " + response.status + "; " + contentType + "). " + detail);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  return assertSupportedImage(bytes, "HTTP " + response.status + "; Content-Type=" + contentType);
}

/**
 * Load the exact artwork image selected by the admin.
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
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(clean);
    } catch {
      throw new Error("مسیر تصویر محصول معتبر نیست.");
    }

    const file = path.resolve(PUBLIC_DIR, "." + decodedPath);
    if (!file.startsWith(PUBLIC_DIR + path.sep)) {
      throw new Error("مسیر تصویر نامعتبر است.");
    }

    try {
      const bytes = await fs.readFile(file);
      if (bytes.length) return assertSupportedImage(bytes, "local public file");
    } catch (error) {
      // Vercel serves public assets from its static layer; they are not always
      // present in the serverless function filesystem. Fetch them via this
      // deployment as a fallback, using the project's automation bypass secret
      // when Preview SSO protection is enabled.
      if (error instanceof Error && error.message.includes("به‌جای فایل JPEG/PNG/WebP")) {
        throw error;
      }
    }

    const base =
      origin ||
      process.env.NEXT_PUBLIC_SITE_URL ||
      (process.env.VERCEL_URL ? "https://" + process.env.VERCEL_URL : "");
    if (!base) throw new Error("فایل تصویر محصول روی سرور پیدا نشد.");

    const bypass = process.env.VERCEL_AUTOMATION_BYPASS?.trim();
    const headers = bypass ? { "x-vercel-protection-bypass": bypass } : undefined;
    return fetchBytes(base.replace(/\/$/, "") + clean, headers);
  }

  const studio = /^\/api\/image-studio\/assets\/([^/]+)\/image$/.exec(clean);
  if (studio) {
    const asset = await db.imageStudioAsset.findUnique({
      where: { id: studio[1] },
      select: {
        originalFileId: true,
        processedFileId: true,
        originalFilePath: true,
        processedFilePath: true,
        selectedVariant: true,
        status: true,
      },
    });
    if (!asset) throw new Error("تصویر آتلیه پیدا نشد.");

    // Before admin review, the original private upload is the only guaranteed
    // available variant. Only use PROCESSED after a review-ready/approved asset
    // has a processed path; otherwise safely fall back to ORIGINAL.
    const canUseSelectedVariant = asset.status === "READY_FOR_REVIEW" || asset.status === "APPROVED";
    const wantsProcessed = canUseSelectedVariant && asset.selectedVariant.toLowerCase() === "processed";
    const fileId = wantsProcessed
      ? asset.processedFileId || asset.originalFileId
      : asset.originalFileId || asset.processedFileId;
    if (fileId) {
      const stored = await db.studioBinaryAsset.findUnique({ where: { id: fileId }, select: { data: true, blobPathname: true, contentType: true } });
      if (stored && (stored.blobPathname || stored.data)) {
        const bytes = await readStudioBinaryBuffer(stored);
        return assertSupportedImage(bytes, "private Risheh storage");
      }
    }

    // Existing legacy ImageKit assets remain readable until migrated. New
    // uploads and generated files are saved in StudioBinaryAsset instead.
    const filePath = wantsProcessed
      ? asset.processedFilePath || asset.originalFilePath
      : asset.originalFilePath || asset.processedFilePath;
    if (!filePath) throw new Error("فایل اصلی یا پردازش‌شده تصویر در فضای ریشه پیدا نشد.");
    return fetchBytes(createImageKitSignedUrl(filePath, 600));
  }

  throw new Error("نوع نشانی تصویر برای ساخت مدل سه‌بعدی پشتیبانی نمی‌شود.");
}

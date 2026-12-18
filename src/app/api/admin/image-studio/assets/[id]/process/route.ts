import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { createImageKitSignedUrl } from "@/lib/image-studio/imagekit";
import { readStudioBinaryBuffer, uploadStudioBinary, deleteStudioBinaryBlob } from "@/lib/studio-binary-storage";
import {
  assertSafeDownloadUrl,
  decryptApiKey,
  getAiStudioProvider,
  providerEndpoint,
} from "@/lib/ai-studios/provider";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_RESULT_BYTES = 20 * 1024 * 1024;
const DEFAULT_PROMPT = "Create a premium, photorealistic product catalogue image. Preserve the exact product, its shape, craftsmanship, colors, patterns, proportions and details. Remove the existing background and place the product on a clean, elegant neutral studio background with soft natural shadows. Do not add text, logos, props, ornaments or extra objects.";

async function readImageResult(response: Response): Promise<Buffer> {
  const type = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type.startsWith("image/")) {
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_RESULT_BYTES) throw new Error("حجم خروجی تصویر معتبر نیست.");
    return bytes;
  }

  const json = await response.json().catch(() => null) as {
    result?: { image?: string };
    data?: Array<{ b64_json?: string; url?: string }>;
    b64_json?: string;
    image_base64?: string;
    url?: string;
  } | null;
  const encoded = json?.result?.image || json?.data?.[0]?.b64_json || json?.b64_json || json?.image_base64;
  if (encoded) {
    const bytes = Buffer.from(encoded, "base64");
    if (!bytes.length || bytes.length > MAX_RESULT_BYTES) throw new Error("حجم خروجی تصویر معتبر نیست.");
    return bytes;
  }
  const outputUrl = json?.data?.[0]?.url || json?.url;
  if (outputUrl) {
    const safeUrl = await assertSafeDownloadUrl(outputUrl);
    const imageResponse = await fetch(safeUrl, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    if (!imageResponse.ok || !imageResponse.headers.get("content-type")?.toLowerCase().startsWith("image/")) {
      throw new Error("دریافت فایل خروجی تصویر از سرویس‌دهنده ناموفق بود.");
    }
    const bytes = Buffer.from(await imageResponse.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_RESULT_BYTES) throw new Error("حجم خروجی تصویر معتبر نیست.");
    return bytes;
  }
  throw new Error("پاسخ API تصویر، فایل یا فیلد استاندارد تصویر را برنگرداند.");
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  const { id } = await context.params;
  const body = await req.json().catch(() => null) as { prompt?: string; providerStudio?: string } | null;
  const asset = await db.imageStudioAsset.findUnique({ where: { id } });
  if (!asset) return NextResponse.json({ ok: false, error: "تصویر در صف استودیو پیدا نشد." }, { status: 404 });
  if (!["QUEUED", "FAILED"].includes(asset.status)) {
    return NextResponse.json({ ok: false, error: "این تصویر در وضعیت قابل پردازش نیست." }, { status: 409 });
  }
  if (!asset.originalFileId) return NextResponse.json({ ok: false, error: "فایل اصلی تصویر در فضای داخلی ریشه پیدا نشد." }, { status: 404 });
  let original = await db.studioBinaryAsset.findUnique({ where: { id: asset.originalFileId } });
  if (!original && asset.originalFilePath) {
    // Migrate an already-uploaded legacy ImageKit source into Risheh storage
    // the first time the administrator processes it.
    try {
      const legacyUrl = createImageKitSignedUrl(asset.originalFilePath, 300);
      const legacyResponse = await fetch(legacyUrl, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      });
      const legacyType = (legacyResponse.headers.get("content-type") || "").split(";")[0].toLowerCase();
      if (!legacyResponse.ok || !legacyType.startsWith("image/")) {
        throw new Error("دریافت تصویر قدیمی از فضای ذخیره‌سازی قبلی ناموفق بود.");
      }
      const legacyBytes = Buffer.from(await legacyResponse.arrayBuffer());
      if (!legacyBytes.length || legacyBytes.length > MAX_RESULT_BYTES) {
        throw new Error("حجم تصویر قدیمی معتبر نیست.");
      }
      const newFileId = randomUUID();
      await db.$transaction(async (tx) => {
        await tx.studioBinaryAsset.create({
          data: {
            id: newFileId,
            contentType: legacyType,
            fileName: asset.id + "-original-legacy",
            byteSize: legacyBytes.length,
            data: legacyBytes,
          },
        });
        await tx.imageStudioAsset.update({
          where: { id },
          data: { originalFileId: newFileId },
        });
      });
      original = await db.studioBinaryAsset.findUnique({ where: { id: newFileId } });
    } catch (error) {
      return NextResponse.json({
        ok: false,
        error: error instanceof Error ? error.message : "مهاجرت تصویر قدیمی به فضای داخلی ریشه ناموفق بود.",
      }, { status: 502 });
    }
  }
  if (!original) return NextResponse.json({ ok: false, error: "فایل اصلی تصویر در فضای داخلی ریشه پیدا نشد." }, { status: 404 });

  let originalBytes: Buffer;
  try {
    // New private media lives in Vercel Blob; legacy rows may still store
    // bytes directly in PostgreSQL. Read through the storage adapter so both
    // formats reach the AI provider as real image bytes.
    originalBytes = await readStudioBinaryBuffer(original);
  } catch (error) {
    return NextResponse.json({
      ok: false,
      error: error instanceof Error ? error.message : "خواندن تصویر اصلی از فضای خصوصی ریشه ناموفق بود.",
    }, { status: 502 });
  }

  const providerStudio = body?.providerStudio === "KNOCKOUT" ? "KNOCKOUT" : "IMAGE";
  const provider = await getAiStudioProvider(providerStudio);
  if (!provider) return NextResponse.json({ ok: false, error: "ابتدا API استودیوی تصویر را در همین پنل تنظیم و ذخیره کنید." }, { status: 409 });
  if (provider.protocol !== "OPENAI_IMAGES_EDIT" && provider.protocol !== "CLOUDFLARE_WORKERS_AI" && provider.protocol !== "PHOTOROOM_IMAGE_EDIT" && provider.protocol !== "KNOCKOUT_REPLACE_BG") {
    return NextResponse.json({ ok: false, error: "پروتکل API انتخاب‌شده برای استودیوی تصویر پشتیبانی نمی‌شود." }, { status: 409 });
  }
  if (provider.protocol !== "KNOCKOUT_REPLACE_BG" && provider.lastTestStatus !== "SUCCESS") return NextResponse.json({ ok: false, error: "ابتدا اتصال API استودیوی تصویر را تست کنید؛ سپس پردازش را آغاز کنید." }, { status: 409 });

  const prompt = (body?.prompt || DEFAULT_PROMPT).trim().slice(0, 3000);
  let uploadedPathname: string | null = null;
  try {
    await db.imageStudioAsset.update({
      where: { id },
      data: { status: "PROCESSING", errorMessage: null, processingAttempts: { increment: 1 } },
    });

    const form = new FormData();
    if (provider.protocol === "KNOCKOUT_REPLACE_BG") {
      if (originalBytes.length > 10 * 1024 * 1024) throw new Error("Knockout در این endpoint تصویر حداکثر ۱۰ مگابایت می‌پذیرد.");
      const metadata = await sharp(originalBytes).metadata();
      if ((metadata.width || 0) > 4096 || (metadata.height || 0) > 4096) throw new Error("ابعاد تصویر باید حداکثر ۴۰۹۶×۴۰۹۶ باشد.");
      form.append("file", new Blob([new Uint8Array(originalBytes)], { type: original.contentType }), original.fileName || "product-image");
      form.append("bg_color", "#FFFFFF");
      form.append("format", "png");
    } else if (provider.protocol === "CLOUDFLARE_WORKERS_AI") {
      // FLUX.2 [klein] expects multipart input_image_0 and every reference
      // image must be smaller than 512x512. Keep the original in private storage;
      // create a temporary aspect-preserving model input only for this request.
      const referenceImage = await sharp(originalBytes, { failOn: "error", limitInputPixels: 40000 * 40000 })
        .rotate()
        .resize(511, 511, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 90 })
        .toBuffer();
      const referenceMeta = await sharp(referenceImage).metadata();
      const sourceMeta = await sharp(originalBytes).metadata();
      const sourceWidth = sourceMeta.width || 1024;
      const sourceHeight = sourceMeta.height || 768;
      const scale = Math.min(1, 1536 / Math.max(sourceWidth, sourceHeight));
      const outputWidth = Math.max(256, Math.min(1920, Math.round((sourceWidth * scale) / 8) * 8));
      const outputHeight = Math.max(256, Math.min(1920, Math.round((sourceHeight * scale) / 8) * 8));
      if (!referenceMeta.width || referenceMeta.width >= 512 || !referenceMeta.height || referenceMeta.height >= 512) {
        throw new Error("تصویر مرجع برای FLUX.2 باید کوچک‌تر از ۵۱۲×۵۱۲ پیکسل باشد.");
      }
      form.append("prompt", prompt);
      form.append("input_image_0", new Blob([new Uint8Array(referenceImage)], { type: "image/webp" }), "reference.webp");
      form.append("width", String(outputWidth));
      form.append("height", String(outputHeight));
    } else if (provider.protocol === "PHOTOROOM_IMAGE_EDIT") {
      // Official Photoroom v2 Image Editing API field names.
      // Sandbox mode is forced server-side and never exposes the credential.
      form.append(
        "imageFile",
        new Blob([new Uint8Array(originalBytes)], { type: original.contentType }),
        original.fileName || "product.webp",
      );
      form.append("removeBackground", "false");
      form.append("referenceBox", "originalImage");
      form.append("editWithAI.mode", "ai.auto");
      form.append(
        "editWithAI.prompt",
        prompt +
          " Preserve the exact identity, silhouette, proportions, material, craftsmanship, colors, patterns, labels and fine details of the original product. Do not invent, replace or distort the product.",
      );
    } else {
      form.append("model", provider.model);
      form.append("prompt", prompt);
      form.append("response_format", "b64_json");
      form.append("image", new Blob([new Uint8Array(originalBytes)], { type: original.contentType }), original.fileName || "product.webp");
    }

    const apiKey = decryptApiKey(provider.apiKeyEncrypted);
    const requestHeaders: Record<string, string> =
      provider.protocol === "KNOCKOUT_REPLACE_BG"
        ? { Authorization: "Bearer " + apiKey, Accept: "image/png, image/jpeg" }
        : provider.protocol === "PHOTOROOM_IMAGE_EDIT"
        ? {
            "x-api-key": apiKey.startsWith("sandbox_") ? apiKey : "sandbox_" + apiKey,
            Accept: "image/png, image/jpeg, application/json",
          }
        : provider.protocol === "CLOUDFLARE_WORKERS_AI"
          ? { Authorization: "Bearer " + apiKey }
          : { Authorization: "Bearer " + apiKey };

    const upstream = await fetch(providerEndpoint(provider.baseUrl, provider.generatePath), {
      method: "POST",
      headers: requestHeaders,
      body: form,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(50000),
    });
    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => "");
      if (provider.protocol === "PHOTOROOM_IMAGE_EDIT") {
        let detailMessage = detail.slice(0, 700).replace(/\s+/g, " ").trim();
        try {
          const parsed = JSON.parse(detail) as {
            error?: string | { message?: string; details?: unknown };
            message?: string;
            errors?: Array<{ message?: string }>;
          };
          const nested = typeof parsed.error === "string"
            ? parsed.error
            : parsed.error?.message;
          detailMessage =
            nested ||
            parsed.message ||
            parsed.errors?.map((item) => item.message).filter(Boolean).join("; ") ||
            JSON.stringify(parsed.error ?? parsed.errors ?? parsed).slice(0, 700);
        } catch {
          // Keep the bounded raw response text when Photoroom does not return JSON.
        }
        if (upstream.status === 401 || upstream.status === 403) {
          throw new Error("Photoroom کلید Sandbox را نپذیرفت. کلید API باید از API Dashboard همان Space گرفته شده باشد و با پیشوند sandbox_ ارسال شود. " + detailMessage);
        }
        if (upstream.status === 402 || upstream.status === 429) {
          throw new Error("سهمیه رایگان Photoroom Sandbox تمام شده یا محدودیت درخواست فعال است. سقف مستندشده ۱۰۰ درخواست در روز و ۱۰۰۰ درخواست در ماه است. " + detailMessage);
        }
        throw new Error("Photoroom Image Editing با HTTP " + upstream.status + " پاسخ داد. " + detailMessage);
      }
      const payload = detail ? (() => { try { return JSON.parse(detail) as { errors?: Array<{ code?: number; message?: string }> }; } catch { return null; } })() : null;
      const authCode = payload?.errors?.find((item) => item.code === 10000 || item.code === 9106)?.code;
      if (authCode === 10000) {
        throw new Error("Cloudflare توکن را دریافت کرده اما مجوز Workers AI ندارد (10000). توکن را با مجوز Account → Workers AI → Read و Workers AI → Write/Edit برای همان Account جایگزین کنید؛ مجوز AI Gateway کافی نیست.");
      }
      if (authCode === 9106) {
        throw new Error("Cloudflare توکن را معتبر نمی‌شناسد (9106). کلید API را دوباره بسازید و در تنظیمات استودیو ذخیره کنید.");
      }
      throw new Error("سرویس تصویر با HTTP " + upstream.status + " پاسخ داد. " + detail.slice(0, 500).replace(/\s+/g, " "));
    }
    const result = await readImageResult(upstream);
    const normalized = await sharp(result, { failOn: "error", limitInputPixels: 40000 * 40000 })
      .rotate()
      .resize(4096, 4096, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 95, effort: 5 })
      .toBuffer();
    if (!normalized.length || normalized.length > MAX_RESULT_BYTES) throw new Error("حجم تصویر نهایی از حد مجاز بیشتر است.");

    const fileId = randomUUID();
    const stored = await uploadStudioBinary(fileId, "image-studio", id + "-processed.webp", "image/webp", normalized);
    uploadedPathname = stored.blobPathname;
    await db.$transaction(async (tx) => {
      await tx.studioBinaryAsset.create({
        data: {
          id: fileId,
          contentType: "image/webp",
          fileName: id + "-processed.webp",
          byteSize: stored.byteSize,
          data: null,
          blobPathname: stored.blobPathname,
        },
      });
      await tx.imageStudioAsset.update({
        where: { id },
        data: {
          processedFileId: fileId,
          processedFilePath: "/api/image-studio/assets/" + id + "/image?variant=processed",
          processedBytes: normalized.length,
          status: "READY_FOR_REVIEW",
          selectedVariant: "PROCESSED",
          errorMessage: null,
        },
      });
    });
    uploadedPathname = null;
    if (providerStudio === "KNOCKOUT") {
      await db.aiStudioProvider.update({ where: { studio: "KNOCKOUT" }, data: { lastTestedAt: new Date(), lastTestStatus: "SUCCESS", lastTestMessage: "پردازش واقعی تصویر موفق بود و خروجی برای بازبینی ذخیره شد." } });
    }
    return NextResponse.json({
      ok: true,
      status: "READY_FOR_REVIEW",
      processedUrl: "/api/image-studio/assets/" + id + "/image?variant=processed",
      message: "خروجی استودیوی تصویر تولید شد و برای بازبینی شما آماده است.",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (uploadedPathname) {
      await deleteStudioBinaryBlob({ blobPathname: uploadedPathname }).catch((cleanupError) => {
        console.error("[image-studio] processed blob cleanup failed:", cleanupError);
      });
    }
    const message = error instanceof Error ? error.message : "تولید تصویر ناموفق بود.";
    if (providerStudio === "KNOCKOUT") {
      await db.aiStudioProvider.update({ where: { studio: "KNOCKOUT" }, data: { lastTestedAt: new Date(), lastTestStatus: "FAILED", lastTestMessage: message.slice(0, 500) } }).catch(() => undefined);
    }
    await db.imageStudioAsset.update({
      where: { id },
      data: { status: "FAILED", errorMessage: message.slice(0, 1000) },
    }).catch(() => undefined);
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}

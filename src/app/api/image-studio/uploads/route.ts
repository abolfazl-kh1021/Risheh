import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { db } from "@/lib/db";
import { getCurrentUser, rateLimit } from "@/lib/session";
import { uploadStudioBinary, deleteStudioBinaryBlob } from "@/lib/studio-binary-storage";

export const runtime = "nodejs";
export const maxDuration = 30;

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "ARTISAN" && user.role !== "ADMIN")) {
    return NextResponse.json({ ok: false, error: "بارگذاری تصویر فقط برای استادکاران فعال است." }, { status: 403 });
  }
  if (!rateLimit("image-studio:" + user.id, 40, 300_000)) {
    return NextResponse.json({ ok: false, error: "تعداد بارگذاری‌ها بیش از حد مجاز است." }, { status: 429 });
  }

  let form: FormData;
  try { form = await req.formData(); }
  catch { return NextResponse.json({ ok: false, error: "فایل ارسالی معتبر نیست." }, { status: 400 }); }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ ok: false, error: "فایل تصویر ارسال نشده است." }, { status: 400 });
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    return NextResponse.json({ ok: false, error: "فقط JPG، PNG و WebP مجاز است." }, { status: 415 });
  }
  if (!file.size || file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ ok: false, error: "حجم تصویر بهینه‌شده باید حداکثر ۴ مگابایت باشد." }, { status: 413 });
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const signatureValid =
    (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
    (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) ||
    (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP");
  if (!signatureValid) return NextResponse.json({ ok: false, error: "محتوای فایل با نوع تصویر اعلام‌شده مطابقت ندارد." }, { status: 415 });

  let uploadedPathname: string | null = null;
  try {
    const normalized = await sharp(bytes, { failOn: "error", limitInputPixels: 40000 * 40000 })
      .rotate()
      .resize(4096, 4096, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 94, effort: 5 })
      .toBuffer();
    if (!normalized.length || normalized.length > MAX_OUTPUT_BYTES) {
      return NextResponse.json({ ok: false, error: "حجم تصویر پس از بهینه‌سازی هنوز بیش از ۴ مگابایت است؛ تصویر کم‌حجم‌تری انتخاب کنید." }, { status: 413 });
    }

    const assetId = randomUUID();
    const fileId = randomUUID();
    const imagePath = "/api/image-studio/assets/" + assetId + "/image";
    const dimensions = await sharp(normalized).metadata();
    const stored = await uploadStudioBinary(fileId, "product-images", assetId + "-original.webp", "image/webp", normalized);
    uploadedPathname = stored.blobPathname;
    await db.$transaction(async (tx) => {
      await tx.studioBinaryAsset.create({
        data: {
          id: fileId,
          contentType: "image/webp",
          fileName: assetId + "-original.webp",
          byteSize: stored.byteSize,
          data: null,
          blobPathname: stored.blobPathname,
        },
      });
      await tx.imageStudioAsset.create({
        data: {
          id: assetId, uploaderId: user.id, originalFileId: fileId,
          originalFilePath: imagePath + "?variant=original", processedFileId: null,
          processedFilePath: null, contentType: "image/webp", originalBytes: normalized.length,
          processedBytes: null, status: "QUEUED", selectedVariant: "ORIGINAL",
        },
      });
    });

    uploadedPathname = null;
    return NextResponse.json({
      ok: true, assetId, imagePath, width: dimensions.width, height: dimensions.height,
      message: "تصویر به‌صورت خصوصی در فضای ذخیره‌سازی ریشه ثبت شد.",
    }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (uploadedPathname) {
      await deleteStudioBinaryBlob({ blobPathname: uploadedPathname }).catch((cleanupError) => {
        console.error("[image-studio] private blob cleanup failed:", cleanupError);
      });
    }
    console.error("[image-studio] private image upload failed:", error);
    return NextResponse.json({ ok: false, error: "ذخیره‌سازی امن تصویر در ریشه ناموفق بود." }, { status: 500 });
  }
}

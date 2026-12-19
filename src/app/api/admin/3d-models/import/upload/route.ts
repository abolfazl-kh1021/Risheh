import { randomUUID } from "node:crypto";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { checkProduct3dEligibility } from "@/lib/3d/permissions";
import { db } from "@/lib/db";

export const runtime = "nodejs";

const MAX_GLB_BYTES = 250 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type UploadPayload = {
  productId?: string;
  imageIndex?: number;
  modelId?: string;
  fileId?: string;
};

export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  try {
    const body = await request.json() as HandleUploadBody;
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const user = await getCurrentUser();
        if (!user || user.role !== "ADMIN") {
          throw new Error("برای بارگذاری مدل سه‌بعدی دسترسی مدیر لازم است.");
        }

        let payload: UploadPayload;
        try {
          payload = JSON.parse(clientPayload || "{}") as UploadPayload;
        } catch {
          throw new Error("اطلاعات بارگذاری معتبر نیست.");
        }

        const productId = String(payload.productId || "");
        const modelId = String(payload.modelId || "");
        const fileId = String(payload.fileId || "");
        const imageIndex = Number(payload.imageIndex);
        if (!productId || !UUID_PATTERN.test(modelId) || !UUID_PATTERN.test(fileId) ||
            !Number.isInteger(imageIndex) || imageIndex < 0) {
          throw new Error("شناسه‌های محصول یا فایل معتبر نیستند.");
        }

        const expectedPathname = "risheh/studio/3d-models/" + fileId + "/tripo-model.glb";
        if (pathname !== expectedPathname) {
          throw new Error("مسیر ذخیره فایل مجاز نیست.");
        }

        const eligibility = await checkProduct3dEligibility(productId);
        if (!eligibility.ok) throw new Error(eligibility.error);

        const product = await db.artwork.findUnique({
          where: { id: productId },
          select: { status: true, images: true },
        });
        if (!product || product.status !== "PUBLISHED") {
          throw new Error("فقط محصول منتشرشده قابلیت دریافت مدل سه‌بعدی دارد.");
        }
        let images: string[];
        try { images = JSON.parse(product.images || "[]") as string[]; }
        catch { images = []; }
        if (!images[imageIndex]) throw new Error("تصویر مرجع انتخاب‌شده برای این محصول پیدا نشد.");

        const active = await db.product3DModel.findFirst({
          where: { productId, generationMethod: "IMAGE_TO_3D", status: { in: ["PENDING", "PROCESSING"] } },
          select: { id: true },
        });
        if (active) throw new Error("برای این محصول یک عملیات سه‌بعدی در حال اجراست.");

        return {
          allowedContentTypes: ["model/gltf-binary", "application/octet-stream"],
          maximumSizeInBytes: MAX_GLB_BYTES,
          addRandomSuffix: false,
          tokenPayload: JSON.stringify({
            productId,
            imageIndex,
            modelId,
            fileId,
            adminActor: user.phone ?? user.email ?? user.name,
          }),
        };
      },
    });

    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store", "X-Upload-Request-Id": requestId },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "صدور مجوز بارگذاری فایل ناموفق بود.";
    const status = /دسترسی مدیر|دسترسی مدیریتی|admin/i.test(message) ? 403 : 400;
    console.error("[admin-3d-upload] token generation failed", {
      requestId,
      name: error instanceof Error ? error.name : "UnknownError",
      message,
    });
    return NextResponse.json(
      { error: message, requestId },
      { status, headers: { "Cache-Control": "no-store", "X-Upload-Request-Id": requestId } },
    );
  }
}

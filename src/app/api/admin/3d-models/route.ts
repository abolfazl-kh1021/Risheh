import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { checkProduct3dEligibility } from "@/lib/3d/permissions";
import { loadProductImage, detectProductImageMime } from "@/lib/3d/imageSource";
import { invalidatePublicCatalog } from "@/lib/data";
import { uploadStudioBinary, deleteStudioBinaryBlob } from "@/lib/studio-binary-storage";
import {
  assertSafeDownloadUrl,
  decryptApiKey,
  getAiStudioProvider,
  providerEndpoint,
} from "@/lib/ai-studios/provider";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_GLB_BYTES = 45 * 1024 * 1024;

type ProviderResult = {
  glb_base64?: string;
  model_base64?: string;
  file_base64?: string;
  model_url?: string;
  output_url?: string;
  url?: string;
  data?: { glb_base64?: string; model_base64?: string; model_url?: string };
  result?: { glb_base64?: string; model_base64?: string; model_url?: string };
};

async function readGlb(response: Response): Promise<Buffer> {
  const contentType = (response.headers.get("content-type") || "").split(";")[0].toLowerCase();
  let bytes: Buffer;
  if (contentType.includes("model/gltf-binary") || contentType === "application/octet-stream") {
    bytes = Buffer.from(await response.arrayBuffer());
  } else {
    const json = await response.json().catch(() => null) as ProviderResult | null;
    const encoded =
      json?.glb_base64 || json?.model_base64 || json?.file_base64 ||
      json?.data?.glb_base64 || json?.data?.model_base64 ||
      json?.result?.glb_base64 || json?.result?.model_base64;
    if (encoded) {
      bytes = Buffer.from(encoded, "base64");
    } else {
      const fileUrl = json?.model_url || json?.output_url || json?.url ||
        json?.data?.model_url || json?.result?.model_url;
      if (!fileUrl) throw new Error("پاسخ API فاقد فایل GLB، مقدار Base64 یا نشانی خروجی است.");
      const safeUrl = await assertSafeDownloadUrl(fileUrl);
      const downloaded = await fetch(safeUrl, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(25000),
      });
      if (!downloaded.ok || !downloaded.body) throw new Error("دریافت فایل سه‌بعدی از سرویس‌دهنده ناموفق بود.");
      const downloadType = (downloaded.headers.get("content-type") || "").toLowerCase();
      if (downloadType.includes("text/html") || downloadType.includes("application/json")) {
        throw new Error("نشانی خروجی به‌جای فایل مدل، صفحه یا پاسخ JSON برگرداند.");
      }
      bytes = Buffer.from(await downloaded.arrayBuffer());
    }
  }

  if (!bytes.length || bytes.length > MAX_GLB_BYTES) throw new Error("حجم فایل GLB خالی یا بیشتر از ۴۵ مگابایت است.");
  if (bytes.length < 12 || bytes.toString("ascii", 0, 4) !== "glTF") {
    throw new Error("فایل برگشتی GLB معتبر نیست؛ امضای باینری glTF پیدا نشد.");
  }
  return bytes;
}

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });

  const productId = req.nextUrl.searchParams.get("productId") ?? undefined;
  const rows = await db.product3DModel.findMany({
    omit: { viewerHtml: true },
    where: { generationMethod: "IMAGE_TO_3D", ...(productId ? { productId } : {}) },
    include: {
      product: {
        select: {
          id: true, code: true, title: true, slug: true, images: true, status: true,
          seller: { select: { name: true, shopTitle: true, planId: true } },
        },
      },
    },
    orderBy: [{ productId: "asc" }, { version: "desc" }],
    take: 300,
  });

  return NextResponse.json({
    ok: true,
    models: rows.map((model) => {
      let images: string[] = [];
      try { images = JSON.parse(model.product.images || "[]") as string[]; } catch { images = []; }
      return {
        id: model.id,
        productId: model.productId,
        templateId: model.templateId,
        generationMethod: model.generationMethod,
        generationProvider: model.generationProvider,
        generationProgress: model.generationProgress,
        generationStage: model.generationStage,
        generationError: model.generationError,
        generationAttempts: model.generationAttempts,
        hasModel: Boolean(model.modelUrl && model.modelFileId),
        imageIndex: model.imageIndex,
        previewUrl: model.previewUrl,
        product: {
          ...model.product,
          images,
          sellerName: model.product.seller.shopTitle ?? model.product.seller.name,
          sellerPlanId: model.product.seller.planId,
        },
        status: model.status,
        productType: model.productType,
        adminNotes: model.adminNotes,
        rejectionReason: model.rejectionReason,
        version: model.version,
        createdAt: model.createdAt.toISOString(),
        updatedAt: model.updatedAt.toISOString(),
      };
    }),
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  }

  const body = await req.json().catch(() => null) as {
    productId?: string;
    imageIndex?: number;
    prompt?: string;
  } | null;
  if (!body?.productId) {
    return NextResponse.json({ ok: false, error: "محصول را انتخاب کنید." }, { status: 400 });
  }

  const eligibility = await checkProduct3dEligibility(body.productId);
  if (!eligibility.ok) {
    return NextResponse.json({ ok: false, error: eligibility.error }, { status: 403 });
  }

  const product = await db.artwork.findUnique({
    where: { id: body.productId },
    select: { id: true, title: true, images: true, status: true, code: true },
  });
  if (!product || product.status !== "PUBLISHED") {
    return NextResponse.json({ ok: false, error: "فقط محصول منتشرشده قابلیت تولید مدل سه‌بعدی دارد." }, { status: 409 });
  }

  let images: string[];
  try { images = JSON.parse(product.images || "[]") as string[]; }
  catch { images = []; }
  const imageIndex = Number(body.imageIndex ?? 0);
  if (!Number.isInteger(imageIndex) || imageIndex < 0 || imageIndex >= images.length || !images[imageIndex]) {
    return NextResponse.json({ ok: false, error: "تصویر انتخاب‌شده معتبر نیست." }, { status: 400 });
  }

  const active = await db.product3DModel.findFirst({
    where: { productId: product.id, generationMethod: "IMAGE_TO_3D", status: { in: ["PENDING", "PROCESSING"] } },
    select: { id: true },
  });
  if (active) return NextResponse.json({ ok: false, error: "برای این محصول یک کار سه‌بعدی در حال اجرا است." }, { status: 409 });

  const provider = await getAiStudioProvider("THREE_D");
  if (!provider) return NextResponse.json({ ok: false, error: "ابتدا API استودیوی سه‌بعدی را در پنل تنظیم و ذخیره کنید." }, { status: 409 });
  if (provider.protocol !== "CUSTOM_3D_JSON") return NextResponse.json({ ok: false, error: "پروتکل API استودیوی سه‌بعدی معتبر نیست." }, { status: 409 });
  if (provider.lastTestStatus !== "SUCCESS") {
    return NextResponse.json({ ok: false, error: "ابتدا اتصال API را از بخش تنظیمات تست کنید و پس از موفقیت، تولید را شروع کنید." }, { status: 409 });
  }

  let uploadedPathname: string | null = null;
  try {
    const imageBytes = await loadProductImage(images[imageIndex], new URL(req.url).origin);
    const imageMimeType = detectProductImageMime(imageBytes);
    if (!imageMimeType) throw new Error("فرمت تصویر محصول برای تولید سه‌بعدی پشتیبانی نمی‌شود.");
    const prompt = (body.prompt || "Create a detailed, realistic, textured 3D reconstruction of the exact product shown in the reference image. Preserve its visible shape, proportions, colors, material appearance and craftsmanship. Generate a valid textured GLB file suitable for a web 3D viewer. Do not add text, logos, background props or unrelated objects.").trim().slice(0, 3000);

    const upstream = await fetch(providerEndpoint(provider.baseUrl, provider.generatePath), {
      method: "POST",
      headers: {
        Authorization: "Bearer " + decryptApiKey(provider.apiKeyEncrypted),
        "Content-Type": "application/json",
        Accept: "model/gltf-binary, application/octet-stream, application/json",
      },
      body: JSON.stringify({
        model: provider.model,
        prompt,
        image_base64: imageBytes.toString("base64"),
        image_data_url: "data:" + imageMimeType + ";base64," + imageBytes.toString("base64"),
        image_mime_type: imageMimeType,
        output_format: "glb",
      }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(55000),
    });
    if (!upstream.ok) {
      const detail = (await upstream.text().catch(() => "")).slice(0, 500).replace(/\s+/g, " ");
      throw new Error("سرویس سه‌بعدی با HTTP " + upstream.status + " پاسخ داد. " + detail);
    }
    const glb = await readGlb(upstream);
    const modelId = randomUUID();
    const fileId = randomUUID();
    const stored = await uploadStudioBinary(fileId, "3d-models", product.code + "-model.glb", "model/gltf-binary", glb);
    uploadedPathname = stored.blobPathname;
    const row = await db.$transaction(async (tx) => {
      const last = await tx.product3DModel.findFirst({
        where: { productId: product.id },
        orderBy: { version: "desc" },
        select: { version: true },
      });
      await tx.studioBinaryAsset.create({
        data: {
          id: fileId,
          contentType: "model/gltf-binary",
          fileName: product.code + "-model.glb",
          byteSize: stored.byteSize,
          data: null,
          blobPathname: stored.blobPathname,
        },
      });
      return tx.product3DModel.create({
        data: {
          id: modelId,
          productId: product.id,
          templateId: null,
          imageIndex,
          modelUrl: "/3d-viewer/" + modelId + "/model.glb",
          modelFileId: fileId,
          previewUrl: images[imageIndex],
          generationMethod: "IMAGE_TO_3D",
          productType: "IMPORTED",
          status: "READY_FOR_REVIEW",
          generationProgress: 100,
          generationError: null,
          generationStage: "خروجی API آماده بازبینی است",
          generationAttempts: 1,
          generationAgentId: null,
          generationClaimedAt: null,
          generationProvider: provider.providerName + " / " + provider.model,
          params: JSON.stringify({ outputFormat: "glb", storage: "vercel-private-blob" }),
          metadata: JSON.stringify({
            provider: provider.providerName,
            model: provider.model,
            source: "admin-api",
            sourceImageIndex: imageIndex,
            createdBy: user.name,
            createdAt: new Date().toISOString(),
          }),
          adminNotes: null,
          rejectionReason: null,
          version: (last?.version ?? 0) + 1,
        },
      });
    });

    uploadedPathname = null;
    await db.auditLog.create({
      data: {
        actor: user.phone ?? user.email ?? user.name,
        action: "THREE_D_MODEL_GENERATE",
        target: product.code,
        detail: provider.providerName + " / " + provider.model + " • " + row.id,
      },
    });
    invalidatePublicCatalog();
    return NextResponse.json({
      ok: true,
      id: row.id,
      version: row.version,
      status: row.status,
      message: "مدل سه‌بعدی از طریق API تولید و در فضای داخلی ریشه ذخیره شد؛ اکنون می‌توانید آن را پیش‌نمایش، تأیید و منتشر کنید.",
    }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (uploadedPathname) {
      await deleteStudioBinaryBlob({ blobPathname: uploadedPathname }).catch((cleanupError) => {
        console.error("[3d] private blob cleanup failed:", cleanupError);
      });
    }
    const message = error instanceof Error ? error.message : "تولید مدل سه‌بعدی ناموفق بود.";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}

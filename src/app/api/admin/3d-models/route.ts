import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { checkProduct3dEligibility } from "@/lib/3d/permissions";
import { invalidatePublicCatalog } from "@/lib/data";

export const runtime = "nodejs";

function safeJson<T>(value: string | null | undefined, fallback: T): T {
  try { return value ? JSON.parse(value) as T : fallback; } catch { return fallback; }
}

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  }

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
    configuration: {
      imageKitReady: Boolean(
        process.env.IMAGEKIT_PUBLIC_KEY &&
        process.env.IMAGEKIT_PRIVATE_KEY &&
        process.env.IMAGEKIT_URL_ENDPOINT
      ),
      agentTokenReady: Boolean(process.env.IMAGE_STUDIO_AGENT_TOKEN),
    },
    models: rows.map((model) => ({
      id: model.id,
      productId: model.productId,
      templateId: model.templateId,
      generationMethod: model.generationMethod,
      generationProvider: model.generationProvider,
      generationProgress: model.generationProgress,
      generationStage: model.generationStage,
      generationError: model.generationError,
      generationAttempts: model.generationAttempts,
      hasModel: Boolean(model.modelUrl),
      imageIndex: model.imageIndex,
      previewUrl: model.previewUrl,
      product: {
        ...model.product,
        images: safeJson<string[]>(model.product.images, []),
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
    })),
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
    select: { id: true, title: true, images: true, status: true },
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
  if (active) {
    return NextResponse.json({ ok: false, error: "برای این محصول یک کار سه‌بعدی در حال اجرا یا انتظار وجود دارد." }, { status: 409 });
  }

  const row = await db.$transaction(async (tx) => {
    const last = await tx.product3DModel.findFirst({
      where: { productId: product.id },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    return tx.product3DModel.create({
      data: {
        productId: product.id,
        templateId: null,
        imageIndex,
        modelUrl: null,
        modelFileId: null,
        previewUrl: images[imageIndex],
        generationMethod: "IMAGE_TO_3D",
        productType: "IMPORTED",
        status: "PENDING",
        generationProgress: 0,
        generationError: null,
        generationStage: "در انتظار اجرای Notebook خصوصی Colab",
        generationAttempts: 0,
        generationAgentId: null,
        generationClaimedAt: null,
        generationProvider: "stabilityai/stable-fast-3d",
        params: JSON.stringify({ foregroundRatio: 0.85, textureSize: 1024 }),
        metadata: JSON.stringify({
          provider: "stabilityai/stable-fast-3d",
          providerUrl: "https://huggingface.co/spaces/stabilityai/stable-fast-3d",
          source: "image-to-3d",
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

  invalidatePublicCatalog();
  return NextResponse.json({
    ok: true,
    id: row.id,
    version: row.version,
    status: row.status,
    message: "درخواست تولید مدل سه‌بعدی ثبت شد. Notebook خصوصی ریشه در Google Colab را باز و سلول پردازش را اجرا کنید.",
  }, { status: 201, headers: { "Cache-Control": "no-store" } });
}

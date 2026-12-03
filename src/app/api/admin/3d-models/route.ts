import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";

export const runtime = "nodejs";

/**
 * Admin 3D Studio — model registry (list).
 * GET /api/admin/3d-models            → every model + product/seller info
 * GET /api/admin/3d-models?productId= → models of one product (version history)
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  }

  const productId = req.nextUrl.searchParams.get("productId");
  const models = await db.product3DModel.findMany({
    where: productId ? { productId } : undefined,
    include: {
      product: {
        select: {
          id: true,
          code: true,
          title: true,
          slug: true,
          images: true,
          seller: { select: { name: true, shopTitle: true, planId: true } },
        },
      },
    },
    orderBy: [{ productId: "asc" }, { version: "desc" }],
    take: 400,
  });

  return NextResponse.json({
    ok: true,
    models: models.map((m) => ({
      id: m.id,
      productId: m.productId,
      product: {
        ...m.product,
        images: JSON.parse(m.product.images || "[]") as string[],
        sellerName: m.product.seller.shopTitle ?? m.product.seller.name,
        sellerPlanId: m.product.seller.planId,
      },
      modelUrl: m.modelUrl,
      previewUrl: m.previewUrl,
      generationMethod: m.generationMethod,
      productType: m.productType,
      status: m.status,
      width: m.width,
      height: m.height,
      depth: m.depth,
      params: m.params ? (JSON.parse(m.params) as Record<string, unknown>) : null,
      metadata: m.metadata ? (JSON.parse(m.metadata) as Record<string, unknown>) : null,
      adminNotes: m.adminNotes,
      rejectionReason: m.rejectionReason,
      version: m.version,
      approvedAt: m.approvedAt?.toISOString() ?? null,
      publishedAt: m.publishedAt?.toISOString() ?? null,
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
    })),
  });
}

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  const assets = await db.imageStudioAsset.findMany({
    where: { status: { in: ["UPLOADING", "QUEUED", "PROCESSING", "READY_FOR_REVIEW", "FAILED"] } },
    include: {
      uploader: { select: { name: true, shopTitle: true, phone: true, email: true } },
      artwork: { select: { id: true, code: true, title: true } },
    },
    orderBy: { createdAt: "asc" },
    take: 100,
  });
  return NextResponse.json({
    ok: true,
    assets: assets.map((asset) => ({
      id: asset.id,
      status: asset.status,
      contentType: asset.contentType,
      originalBytes: asset.originalBytes,
      processedBytes: asset.processedBytes,
      errorMessage: asset.errorMessage,
      createdAt: asset.createdAt.toISOString(),
      originalUrl: asset.originalFilePath ? "/api/image-studio/assets/" + asset.id + "/image?variant=original" : null,
      processedUrl: asset.processedFilePath ? "/api/image-studio/assets/" + asset.id + "/image?variant=processed" : null,
      sellerName: asset.uploader.shopTitle || asset.uploader.name,
      sellerContact: asset.uploader.phone || asset.uploader.email,
      artwork: asset.artwork,
    })),
  });
}

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";

export const runtime = "nodejs";

export async function GET(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false, error: "ابتدا وارد حساب شوید." }, { status: 401 });
  const { id } = await context.params;
  const asset = await db.imageStudioAsset.findUnique({
    where: { id },
    select: { id: true, uploaderId: true, artworkId: true, status: true, errorMessage: true, processedBytes: true, createdAt: true, updatedAt: true },
  });
  if (!asset || (asset.uploaderId !== user.id && user.role !== "ADMIN")) {
    return NextResponse.json({ ok: false, error: "تصویر پیدا نشد." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, asset: { ...asset, createdAt: asset.createdAt.toISOString(), updatedAt: asset.updatedAt.toISOString() } }, {
    headers: { "Cache-Control": "no-store" },
  });
}

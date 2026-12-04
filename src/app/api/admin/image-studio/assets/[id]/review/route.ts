import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { invalidatePublicCatalog } from "@/lib/data";
import { revalidatePath } from "next/cache";

export const runtime = "nodejs";

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  const { id } = await context.params;
  let body: { decision?: string; variant?: string; note?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "درخواست نامعتبر است." }, { status: 400 }); }
  if (!["APPROVE", "REJECT"].includes(body.decision || "")) return NextResponse.json({ ok: false, error: "تصمیم نامعتبر است." }, { status: 400 });
  const variant = body.variant === "ORIGINAL" ? "ORIGINAL" : "PROCESSED";
  const asset = await db.imageStudioAsset.findUnique({ where: { id } });
  if (!asset) return NextResponse.json({ ok: false, error: "تصویر پیدا نشد." }, { status: 404 });
  const failedAssetDecision = asset.status === "FAILED" && (
    (body.decision === "APPROVE" && variant === "ORIGINAL") || body.decision === "REJECT"
  );
  if (asset.status !== "READY_FOR_REVIEW" && !failedAssetDecision) {
    return NextResponse.json({ ok: false, error: "این تصویر آماده بررسی نیست." }, { status: 409 });
  }
  if (body.decision === "APPROVE" && variant === "PROCESSED" && !asset.processedFilePath) {
    return NextResponse.json({ ok: false, error: "خروجی پردازش‌شده وجود ندارد." }, { status: 409 });
  }

  await db.imageStudioAsset.update({
    where: { id },
    data: {
      status: body.decision === "APPROVE" ? "APPROVED" : "REJECTED",
      selectedVariant: variant,
      reviewedAt: new Date(),
      reviewedBy: admin.id,
      adminNotes: body.note?.trim().slice(0, 1000) || null,
    },
  });
  await db.auditLog.create({
    data: {
      actor: admin.phone ?? admin.email ?? admin.name,
      action: body.decision === "APPROVE" ? "IMAGE_STUDIO_APPROVE" : "IMAGE_STUDIO_REJECT",
      target: id,
      detail: (asset.artworkId || "بدون اثر متصل") + " • " + variant + (body.note ? " • " + body.note.slice(0, 300) : ""),
    },
  });
  invalidatePublicCatalog();
  revalidatePath("/");
  return NextResponse.json({ ok: true, message: body.decision === "APPROVE" ? "تصویر تایید شد و نسخه انتخاب‌شده برای نمایش عمومی آماده است." : "تصویر رد شد." });
}

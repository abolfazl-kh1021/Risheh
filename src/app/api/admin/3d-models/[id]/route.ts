import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { checkProduct3dEligibility } from "@/lib/3d/permissions";
import { invalidatePublicCatalog } from "@/lib/data";
import { deleteImageKitFile } from "@/lib/image-studio/imagekit";
import { deleteStudioBinaryBlob } from "@/lib/studio-binary-storage";

export const runtime = "nodejs";
type Action = "approve" | "reject" | "publish" | "unpublish" | "notes" | "retry";

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  }
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null) as {
    action?: Action;
    rejectionReason?: string;
    adminNotes?: string;
  } | null;
  if (!body?.action) {
    return NextResponse.json({ ok: false, error: "عملیات مشخص نشده است." }, { status: 400 });
  }

  const model = await db.product3DModel.findUnique({
    where: { id },
    include: { product: { select: { status: true, seller: { select: { planId: true } } } } },
  });
  if (!model) return NextResponse.json({ ok: false, error: "نسخهٔ سه‌بعدی پیدا نشد." }, { status: 404 });

  if (body.action === "notes") {
    await db.product3DModel.update({
      where: { id },
      data: { adminNotes: body.adminNotes?.trim().slice(0, 1000) || null },
    });
    return NextResponse.json({ ok: true, status: model.status, message: "یادداشت مدیریت ذخیره شد." });
  }

  if (model.generationMethod !== "IMAGE_TO_3D") {
    return NextResponse.json({
      ok: false,
      error: "این نسخه با سیستم قالب قدیمی ساخته شده است. برای تغییرات آن، نسخهٔ جدید مبتنی بر هوش مصنوعی ایجاد کنید.",
    }, { status: 409 });
  }

  const eligibility = await checkProduct3dEligibility(model.productId);
  if (!eligibility.ok) return NextResponse.json({ ok: false, error: eligibility.error }, { status: 403 });
  if (model.product.status !== "PUBLISHED") {
    return NextResponse.json({ ok: false, error: "محصول باید در فروشگاه منتشر شده باشد." }, { status: 409 });
  }

  if (body.action === "retry") {
    return NextResponse.json({
      ok: false,
      error: "صف قدیمی دیگر اجرا نمی‌شود؛ از دکمه «تلاش مجدد» در استودیوی سه‌بعدی برای ارسال مستقیم به API استفاده کنید.",
    }, { status: 409 });
  } else if (body.action === "approve") {
    if (model.status !== "READY_FOR_REVIEW" || !model.modelUrl || !model.modelFileId) {
      return NextResponse.json({ ok: false, error: "فقط مدل GLB کامل و آمادهٔ بازبینی قابل تأیید است." }, { status: 409 });
    }
    await db.product3DModel.update({
      where: { id },
      data: { status: "APPROVED", approvedAt: new Date(), rejectionReason: null },
    });
  } else if (body.action === "publish") {
    if (model.status !== "APPROVED" || !model.modelUrl || !model.modelFileId) {
      return NextResponse.json({ ok: false, error: "ابتدا مدل واقعی را بررسی و تأیید کنید." }, { status: 409 });
    }
    await db.$transaction(async (tx) => {
      await tx.product3DModel.updateMany({
        where: { productId: model.productId, status: "PUBLISHED", id: { not: id } },
        data: { status: "APPROVED" },
      });
      await tx.product3DModel.update({
        where: { id },
        data: { status: "PUBLISHED", publishedAt: new Date() },
      });
    });
  } else if (body.action === "unpublish") {
    if (model.status !== "PUBLISHED") {
      return NextResponse.json({ ok: false, error: "این نسخه منتشر نشده است." }, { status: 409 });
    }
    await db.product3DModel.update({ where: { id }, data: { status: "APPROVED" } });
  } else if (body.action === "reject") {
    const reason = body.rejectionReason?.trim();
    if (model.status !== "READY_FOR_REVIEW" && model.status !== "APPROVED") {
      return NextResponse.json({ ok: false, error: "این وضعیت قابل رد کردن نیست." }, { status: 409 });
    }
    if (!reason) return NextResponse.json({ ok: false, error: "برای رد کردن، ثبت دلیل الزامی است." }, { status: 400 });
    await db.product3DModel.update({
      where: { id },
      data: { status: "REJECTED", rejectionReason: reason.slice(0, 1000) },
    });
  } else {
    return NextResponse.json({ ok: false, error: "عملیات ناشناخته است." }, { status: 400 });
  }

  invalidatePublicCatalog();
  const status =
    body.action === "publish" ? "PUBLISHED" :
    body.action === "retry" ? "PENDING" :
    body.action === "unpublish" || body.action === "approve" ? "APPROVED" : "REJECTED";
  const message =
    body.action === "approve" ? "مدل تولیدشده تأیید شد؛ اکنون قابل انتشار است." :
    body.action === "publish" ? "مدل سه‌بعدی واقعی منتشر شد و دکمهٔ آن در صفحهٔ محصول فعال است." :
    body.action === "unpublish" ? "انتشار متوقف شد؛ فایل مدل و نسخه حفظ شدند." :
    body.action === "retry" ? "کار دوباره در صف تولید قرار گرفت." :
    "مدل رد شد و دلیل آن ثبت شد.";
  return NextResponse.json({ ok: true, status, message }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  }
  const { id } = await ctx.params;
  const model = await db.product3DModel.findUnique({ where: { id } });
  if (!model) return NextResponse.json({ ok: false, error: "نسخهٔ سه‌بعدی پیدا نشد." }, { status: 404 });
  if (["PENDING", "PROCESSING", "APPROVED", "PUBLISHED"].includes(model.status)) {
    return NextResponse.json({ ok: false, error: "کار فعال یا نسخهٔ تأییدشده را نمی‌توان حذف کرد؛ ابتدا وضعیت آن را تعیین کنید." }, { status: 409 });
  }
  if (model.modelFileId) {
    const stored = await db.studioBinaryAsset.findUnique({
      where: { id: model.modelFileId },
      select: { id: true, blobPathname: true },
    });
    if (stored) {
      try {
        await deleteStudioBinaryBlob(stored);
      } catch (error) {
        console.error("[3d] private GLB delete failed:", error);
        return NextResponse.json({ ok: false, error: "حذف فایل خصوصی سه‌بعدی ناموفق بود؛ نسخه حذف نشد." }, { status: 502 });
      }
      await db.studioBinaryAsset.delete({ where: { id: stored.id } });
    } else if (model.modelUrl) {
      // Preserve cleanup for legacy ImageKit-backed rows only.
      try { await deleteImageKitFile(model.modelFileId); }
      catch (error) {
        console.error("[3d] legacy ImageKit model delete failed:", error);
        return NextResponse.json({ ok: false, error: "حذف فایل قدیمی ناموفق بود؛ نسخه حذف نشد." }, { status: 502 });
      }
    }
  }
  await db.product3DModel.delete({ where: { id } });
  invalidatePublicCatalog();
  return NextResponse.json({ ok: true, message: "نسخه و فایل سه‌بعدی آن حذف شدند." });
}

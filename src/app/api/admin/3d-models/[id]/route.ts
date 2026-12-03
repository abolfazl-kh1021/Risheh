import { NextRequest, NextResponse } from "next/server";
import { unlink } from "fs/promises";
import path from "path";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { MODEL_STORAGE_DIR, isValidStorageKey } from "@/lib/3d/storage";
import { invalidatePublicCatalog } from "@/lib/data";

export const runtime = "nodejs";

type LifecycleAction = "approve" | "reject" | "publish" | "unpublish" | "notes";

const STATUS_FA: Record<string, string> = {
  PENDING: "در انتظار فایل",
  PROCESSING: "در حال پردازش",
  READY_FOR_REVIEW: "آماده بازبینی",
  APPROVED: "تاییدشده",
  PUBLISHED: "منتشرشده",
  REJECTED: "ردشده",
  FAILED: "ناموفق",
};

/**
 * Admin 3D Studio — review lifecycle (server-enforced):
 *   approve   : READY_FOR_REVIEW → APPROVED
 *   publish   : APPROVED         → PUBLISHED   (only approved models go live)
 *   unpublish : PUBLISHED        → APPROVED    (never destroys the version)
 *   reject    : READY_FOR_REVIEW → REJECTED    (reason required)
 *   notes     : set adminNotes on any version
 *   DELETE    : only REJECTED/FAILED drafts; PUBLISHED/APPROVED rows are
 *               version history and are never hard-deleted.
 */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  }
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as
    | { action?: LifecycleAction; rejectionReason?: string; adminNotes?: string }
    | null;
  const action = body?.action;
  if (!action) {
    return NextResponse.json({ ok: false, error: "عملیاتی ارسال نشده است." }, { status: 400 });
  }

  const model = await db.product3DModel.findUnique({ where: { id } });
  if (!model) {
    return NextResponse.json({ ok: false, error: "نسخه مدل یافت نشد." }, { status: 404 });
  }

  const s = model.status;
  let data: Record<string, unknown> = {};
  let message = "";

  if (action === "notes") {
    data = { adminNotes: body?.adminNotes?.slice(0, 1000) ?? null };
    message = "یادداشت مدیریت ذخیره شد.";
  } else if (action === "approve") {
    if (s !== "READY_FOR_REVIEW") {
      return NextResponse.json(
        { ok: false, error: `فقط نسخه‌های «آماده بازبینی» قابل تایید هستند (وضعیت فعلی: ${STATUS_FA[s] ?? s}).` },
        { status: 409 }
      );
    }
    data = { status: "APPROVED", approvedAt: new Date(), rejectionReason: null };
    message = "مدل تایید شد؛ اکنون قابل انتشار است.";
  } else if (action === "publish") {
    if (s !== "APPROVED" && s !== "PUBLISHED") {
      return NextResponse.json(
        { ok: false, error: "فقط مدل‌های تاییدشده قابل انتشار هستند. ابتدا بازبینی و تایید را انجام دهید." },
        { status: 409 }
      );
    }
    data = { status: "PUBLISHED", publishedAt: new Date() };
    message = "مدل منتشر شد؛ دکمه نمای ۳۶۰ درجه در صفحه محصول فعال است.";
  } else if (action === "unpublish") {
    if (s !== "PUBLISHED") {
      return NextResponse.json(
        { ok: false, error: "این نسخه در حال حاضر منتشر نشده است." },
        { status: 409 }
      );
    }
    data = { status: "APPROVED" };
    message = "انتشار مدل متوقف شد (نسخه حفظ شد).";
  } else if (action === "reject") {
    if (s !== "READY_FOR_REVIEW" && s !== "APPROVED") {
      return NextResponse.json(
        { ok: false, error: `وضعیت فعلی (${STATUS_FA[s] ?? s}) قابل رد کردن نیست.` },
        { status: 409 }
      );
    }
    const reason = body?.rejectionReason?.trim();
    if (!reason) {
      return NextResponse.json(
        { ok: false, error: "برای رد کردن مدل، ثبت دلیل الزامی است." },
        { status: 400 }
      );
    }
    data = { status: "REJECTED", rejectionReason: reason.slice(0, 1000) };
    message = "مدل رد شد و دلیل آن ثبت شد.";
  } else {
    return NextResponse.json({ ok: false, error: "عملیات ناشناخته." }, { status: 400 });
  }

  await db.product3DModel.update({ where: { id }, data });
  invalidatePublicCatalog();
  return NextResponse.json({ ok: true, message, status: data.status ?? s });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  }
  const { id } = await ctx.params;
  const model = await db.product3DModel.findUnique({ where: { id } });
  if (!model) {
    return NextResponse.json({ ok: false, error: "نسخه مدل یافت نشد." }, { status: 404 });
  }
  if (model.status === "PUBLISHED" || model.status === "APPROVED") {
    return NextResponse.json(
      {
        ok: false,
        error:
          "نسخه‌های تاییدشده/منتشرشده بخشی از تاریخچه محصول هستند و حذف نمی‌شوند؛ از «توقف انتشار» استفاده کنید.",
      },
      { status: 409 }
    );
  }

  await db.product3DModel.delete({ where: { id } });
  if (model.modelUrl && isValidStorageKey(model.modelUrl)) {
    await unlink(path.join(MODEL_STORAGE_DIR, model.modelUrl)).catch(() => undefined);
  }
  invalidatePublicCatalog();
  return NextResponse.json({ ok: true, message: "نسخه مدل حذف شد." });
}

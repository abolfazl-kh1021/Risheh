import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser, rateLimit } from "@/lib/session";
import { notifyAdmins } from "@/lib/notifications";
import { assertPrivateImageKitImage, fetchImageKitFileDetails } from "@/lib/image-studio/imagekit";

export const runtime = "nodejs";
const MAX_PROOF_BYTES = 8 * 1024 * 1024;
const MIME_EXT: Record<string, boolean> = { jpg: true, png: true, webp: true };

function normalizeDigits(value: string): string {
  return value
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "BUYER") return NextResponse.json({ ok: false, error: "برای ثبت اعتراض باید با حساب خریدار وارد شوید." }, { status: 401 });
  if (!rateLimit("delivery-dispute:" + user.id, 4, 60_000)) return NextResponse.json({ ok: false, error: "تعداد درخواست‌ها بیش از حد مجاز است." }, { status: 429 });

  const { id: orderId } = await context.params;
  const order = await db.order.findUnique({
    where: { id: orderId },
    select: { id: true, orderNumber: true, buyerId: true, status: true, deliveredAt: true },
  });
  if (!order || order.buyerId !== user.id) return NextResponse.json({ ok: false, error: "سفارش متعلق به حساب شما نیست." }, { status: 404 });
  if (order.status !== "DELIVERED" || !order.deliveredAt) return NextResponse.json({ ok: false, error: "ثبت اعتراض فقط پس از ثبت زمان تحویل امکان‌پذیر است." }, { status: 409 });
  const elapsed = Date.now() - order.deliveredAt.getTime();
  if (elapsed < 0 || elapsed > 48 * 60 * 60 * 1000) return NextResponse.json({ ok: false, error: "مهلت ثبت اعتراض، ۴۸ ساعت پس از زمان تحویل است و به پایان رسیده است." }, { status: 409 });
  if (await db.deliveryDispute.findUnique({ where: { orderId } })) return NextResponse.json({ ok: false, error: "برای این سفارش قبلاً یک اعتراض ثبت شده است." }, { status: 409 });

  const body = await req.json().catch(() => null) as {
    name?: string; phone?: string; issueType?: string; description?: string; fileId?: string; fileName?: string;
  } | null;
  if (!body) return NextResponse.json({ ok: false, error: "اطلاعات ارسالی معتبر نیست." }, { status: 400 });

  const buyerName = String(body.name ?? "").trim();
  const buyerPhone = normalizeDigits(String(body.phone ?? "")).replace(/[\s-]/g, "");
  const issueType = String(body.issueType ?? "");
  const description = String(body.description ?? "").trim();
  const fileId = String(body.fileId ?? "");
  const fileName = String(body.fileName ?? "");
  if (buyerName.length < 2 || buyerName.length > 60) return NextResponse.json({ ok: false, error: "نام و نام خانوادگی را درست وارد کنید." }, { status: 400 });
  if (!/^09\d{9}$/.test(buyerPhone)) return NextResponse.json({ ok: false, error: "شماره تماس باید یک شماره موبایل معتبر باشد." }, { status: 400 });
  if (!["INCOMPLETE", "DAMAGED", "WRONG_ITEM", "OTHER"].includes(issueType)) return NextResponse.json({ ok: false, error: "نوع اعتراض معتبر نیست." }, { status: 400 });
  if (description.length < 10 || description.length > 1500) return NextResponse.json({ ok: false, error: "توضیحات باید بین ۱۰ تا ۱۵۰۰ نویسه باشد." }, { status: 400 });

  const extension = fileName.split(".").pop()?.toLowerCase() || "";
  const folder = "/risheh/delivery-disputes/" + user.id;
  const prefix = folder + "/";
  if (!MIME_EXT[extension] || !/^[0-9a-f-]{36}-proof\.(jpg|png|webp)$/i.test(fileName) || !fileId) {
    return NextResponse.json({ ok: false, error: "فایل عکس بارگذاری‌شده معتبر نیست." }, { status: 400 });
  }

  try {
    const details = await fetchImageKitFileDetails(fileId);
    const verified = assertPrivateImageKitImage(details, folder, MAX_PROOF_BYTES);
    if (verified.filePath !== prefix + fileName) return NextResponse.json({ ok: false, error: "مسیر تصویر با پرونده سفارش مطابقت ندارد." }, { status: 422 });

    const dispute = await db.deliveryDispute.create({
      data: { orderId, buyerId: user.id, buyerName, buyerPhone, issueType, description, imageFilePath: verified.filePath, status: "OPEN" },
    });
    try {
      await db.auditLog.create({
        data: { actor: user.phone ?? user.email ?? user.name, action: "DELIVERY_DISPUTE_SUBMIT", target: order.orderNumber, detail: issueType + " — " + dispute.id },
      });
    } catch (auditError) { console.error("[delivery-dispute] audit log failed:", auditError); }
    try {
      await notifyAdmins({
        icon: "report_problem",
        title: "اعتراض جدید پس از تحویل کالا",
        body: "برای سفارش " + order.orderNumber + " از طرف " + buyerName + " اعتراض ثبت شده است؛ لطفاً تصویر و توضیحات را بررسی کنید.",
        linkView: "admin",
      });
    } catch (notificationError) { console.error("[delivery-dispute] admin notification failed:", notificationError); }

    return NextResponse.json({ ok: true, message: "اعتراض شما ثبت شد؛ مدیریت ریشه درخواست را بررسی می‌کند و برای هماهنگی با شما تماس می‌گیرد." }, { status: 201 });
  } catch (error) {
    console.error("[delivery-dispute] finalization failed:", error);
    return NextResponse.json({ ok: false, error: "تأیید تصویر و ثبت اعتراض ناموفق بود؛ دوباره تلاش کنید." }, { status: 503 });
  }
}

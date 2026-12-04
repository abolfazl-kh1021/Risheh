import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { getCurrentUser, rateLimit } from "@/lib/session";
import { notifyAdmins } from "@/lib/notifications";
import { assertPrivateImageKitImage, createImageKitUploadAuth, fetchImageKitFileDetails } from "@/lib/image-studio/imagekit";

export const runtime = "nodejs";
export const maxDuration = 30;
const MAX_PROOF_BYTES = 8 * 1024 * 1024;
const MIME_EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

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

  let form: FormData;
  try { form = await req.formData(); }
  catch { return NextResponse.json({ ok: false, error: "اطلاعات ارسالی معتبر نیست." }, { status: 400 }); }

  const buyerName = String(form.get("name") ?? "").trim();
  const buyerPhone = normalizeDigits(String(form.get("phone") ?? "")).replace(/[\s-]/g, "");
  const issueType = String(form.get("issueType") ?? "");
  const description = String(form.get("description") ?? "").trim();
  const file = form.get("image");
  if (buyerName.length < 2 || buyerName.length > 60) return NextResponse.json({ ok: false, error: "نام و نام خانوادگی را درست وارد کنید." }, { status: 400 });
  if (!/^09\d{9}$/.test(buyerPhone)) return NextResponse.json({ ok: false, error: "شماره تماس باید یک شماره موبایل معتبر باشد." }, { status: 400 });
  if (!["INCOMPLETE", "DAMAGED", "WRONG_ITEM", "OTHER"].includes(issueType)) return NextResponse.json({ ok: false, error: "نوع اعتراض معتبر نیست." }, { status: 400 });
  if (description.length < 10 || description.length > 1500) return NextResponse.json({ ok: false, error: "توضیحات باید بین ۱۰ تا ۱۵۰۰ نویسه باشد." }, { status: 400 });
  if (!(file instanceof File)) return NextResponse.json({ ok: false, error: "ارسال عکس کالا الزامی است." }, { status: 400 });

  const extension = MIME_EXT[file.type];
  if (!extension) return NextResponse.json({ ok: false, error: "فرمت تصویر باید JPG، PNG یا WebP باشد." }, { status: 415 });
  if (file.size <= 0 || file.size > MAX_PROOF_BYTES) return NextResponse.json({ ok: false, error: "حجم تصویر باید حداکثر ۸ مگابایت باشد." }, { status: 413 });

  const id = randomUUID();
  const folder = "/risheh/delivery-disputes/" + user.id;
  const fileName = id + "-proof." + extension;
  try {
    const auth = createImageKitUploadAuth(600);
    const uploadForm = new FormData();
    uploadForm.append("file", file, fileName);
    uploadForm.append("fileName", fileName);
    uploadForm.append("publicKey", auth.publicKey);
    uploadForm.append("token", auth.token);
    uploadForm.append("expire", String(auth.expire));
    uploadForm.append("signature", auth.signature);
    uploadForm.append("folder", folder);
    uploadForm.append("isPrivateFile", "true");
    uploadForm.append("useUniqueFileName", "false");

    const uploadResponse = await fetch("https://upload.imagekit.io/api/v1/files/upload", { method: "POST", body: uploadForm, cache: "no-store" });
    const uploaded = await uploadResponse.json() as { fileId?: string; error?: { message?: string } | string; message?: string };
    if (!uploadResponse.ok || !uploaded.fileId) {
      const message = typeof uploaded.error === "string" ? uploaded.error : uploaded.error?.message;
      throw new Error(message || uploaded.message || "بارگذاری تصویر در فضای امن ناموفق بود.");
    }

    const details = await fetchImageKitFileDetails(uploaded.fileId);
    const verified = assertPrivateImageKitImage(details, folder, MAX_PROOF_BYTES);
    if (verified.filePath !== folder + "/" + fileName) return NextResponse.json({ ok: false, error: "مسیر تصویر با پرونده سفارش مطابقت ندارد." }, { status: 422 });

    const dispute = await db.deliveryDispute.create({
      data: { orderId, buyerId: user.id, buyerName, buyerPhone, issueType, description, imageFilePath: verified.filePath, status: "OPEN" },
    });
    await db.auditLog.create({
      data: { actor: user.phone ?? user.email ?? user.name, action: "DELIVERY_DISPUTE_SUBMIT", target: order.orderNumber, detail: issueType + " — " + dispute.id },
    });
    try {
      await notifyAdmins({
        icon: "report_problem",
        title: "اعتراض جدید پس از تحویل کالا",
        body: "برای سفارش " + order.orderNumber + " از طرف " + buyerName + " اعتراض ثبت شده است؛ لطفاً تصویر و توضیحات را بررسی کنید.",
        linkView: "admin",
      });
    } catch (notificationError) {
      // The complaint is already persisted. A notification delivery error
      // must not tell the customer to resubmit an already-created complaint.
      console.error("[delivery-dispute] admin notification failed:", notificationError);
    }
    return NextResponse.json({ ok: true, message: "اعتراض شما ثبت شد؛ مدیریت ریشه درخواست را بررسی می‌کند و برای هماهنگی با شما تماس می‌گیرد." }, { status: 201 });
  } catch (error) {
    console.error("[delivery-dispute] submission failed:", error);
    return NextResponse.json({
      ok: false,
      error: error instanceof Error && error.message.includes("ImageKit is not configured")
        ? "ذخیره‌سازی امن تصویر در سایت پیکربندی نشده است."
        : "ثبت اعتراض و بارگذاری امن تصویر ناموفق بود؛ دوباره تلاش کنید.",
    }, { status: 503 });
  }
}

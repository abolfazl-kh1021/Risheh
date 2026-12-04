import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { getCurrentUser, rateLimit } from "@/lib/session";
import { createImageKitUploadAuth } from "@/lib/image-studio/imagekit";

export const runtime = "nodejs";
const MAX_PROOF_BYTES = 8 * 1024 * 1024;
const MIME_EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "BUYER") return NextResponse.json({ ok: false, error: "برای بارگذاری عکس اعتراض باید با حساب خریدار وارد شوید." }, { status: 401 });
  if (!rateLimit("delivery-dispute-upload:" + user.id, 8, 60_000)) return NextResponse.json({ ok: false, error: "تعداد بارگذاری‌ها بیش از حد مجاز است." }, { status: 429 });

  const { id: orderId } = await context.params;
  const order = await db.order.findUnique({ where: { id: orderId }, select: { buyerId: true, status: true, deliveredAt: true } });
  if (!order || order.buyerId !== user.id) return NextResponse.json({ ok: false, error: "سفارش متعلق به حساب شما نیست." }, { status: 404 });
  if (order.status !== "DELIVERED" || !order.deliveredAt) return NextResponse.json({ ok: false, error: "بارگذاری عکس اعتراض فقط پس از ثبت زمان تحویل ممکن است." }, { status: 409 });
  const elapsed = Date.now() - order.deliveredAt.getTime();
  if (elapsed < 0 || elapsed > 48 * 60 * 60 * 1000) return NextResponse.json({ ok: false, error: "مهلت ۴۸ ساعته ثبت اعتراض به پایان رسیده است." }, { status: 409 });
  if (await db.deliveryDispute.findUnique({ where: { orderId } })) return NextResponse.json({ ok: false, error: "برای این سفارش قبلاً اعتراض ثبت شده است." }, { status: 409 });

  const body = await req.json().catch(() => null) as { contentType?: string; size?: number } | null;
  if (!body) return NextResponse.json({ ok: false, error: "درخواست بارگذاری معتبر نیست." }, { status: 400 });
  const extension = MIME_EXT[body.contentType || ""];
  const size = Number(body.size);
  if (!extension) return NextResponse.json({ ok: false, error: "فقط تصویر JPG، PNG یا WebP قابل ارسال است." }, { status: 415 });
  if (!Number.isInteger(size) || size <= 0 || size > MAX_PROOF_BYTES) return NextResponse.json({ ok: false, error: "حجم تصویر باید حداکثر ۸ مگابایت باشد." }, { status: 413 });

  try {
    const fileName = randomUUID() + "-proof." + extension;
    const folder = "/risheh/delivery-disputes/" + user.id;
    const auth = createImageKitUploadAuth(600);
    return NextResponse.json({
      ok: true, ...auth, folder, fileName,
      uploadUrl: "https://upload.imagekit.io/api/v1/files/upload",
      isPrivateFile: true, expiresIn: 600,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[delivery-dispute] ImageKit upload auth failed:", error);
    return NextResponse.json({ ok: false, error: "ساخت مجوز امن بارگذاری تصویر ناموفق بود؛ تنظیمات ذخیره‌سازی را بررسی کنید." }, { status: 503 });
  }
}

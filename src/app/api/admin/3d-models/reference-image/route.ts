import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { checkProduct3dEligibility } from "@/lib/3d/permissions";
import { loadProductImage, detectProductImageMime } from "@/lib/3d/imageSource";

export const runtime = "nodejs";

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  }

  const productId = req.nextUrl.searchParams.get("productId")?.trim() || "";
  const imageIndex = Number(req.nextUrl.searchParams.get("imageIndex") || "0");
  if (!productId || !Number.isInteger(imageIndex) || imageIndex < 0) {
    return NextResponse.json({ ok: false, error: "محصول یا شماره تصویر معتبر نیست." }, { status: 400 });
  }
  const eligibility = await checkProduct3dEligibility(productId);
  if (!eligibility.ok) return NextResponse.json({ ok: false, error: eligibility.error }, { status: 403 });

  const product = await db.artwork.findUnique({
    where: { id: productId },
    select: { code: true, images: true, status: true },
  });
  if (!product || product.status !== "PUBLISHED") {
    return NextResponse.json({ ok: false, error: "محصول منتشرشده پیدا نشد." }, { status: 404 });
  }

  let images: string[];
  try { images = JSON.parse(product.images || "[]") as string[]; }
  catch { images = []; }
  const imageUrl = images[imageIndex];
  if (!imageUrl) return NextResponse.json({ ok: false, error: "تصویر انتخاب‌شده وجود ندارد." }, { status: 404 });

  try {
    const bytes = await loadProductImage(imageUrl, req.nextUrl.origin);
    const mime = detectProductImageMime(bytes);
    if (!mime) return NextResponse.json({ ok: false, error: "فرمت تصویر مرجع پشتیبانی نمی‌شود." }, { status: 415 });
    const fileName = (product.code || "risheh-artwork").replace(/[^a-zA-Z0-9_-]/g, "-") + "-reference." + EXTENSIONS[mime];
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": mime,
        "Content-Length": String(bytes.length),
        "Content-Disposition": 'attachment; filename="' + fileName + '"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "دریافت تصویر مرجع ناموفق بود.";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}

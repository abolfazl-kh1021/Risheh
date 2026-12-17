"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getCurrentUser, rateLimit } from "@/lib/session";
import { invalidatePublicCatalog } from "@/lib/data";
import { notifyAdmins, notifySeller } from "@/lib/notifications";
import type { ActionResult } from "@/lib/actions/auth";

const addSchema = z.object({
  artworkId: z.string().min(1),
  quantity: z.number().int().min(1).max(10).default(1),
  variant: z.string().max(300).optional().or(z.literal("")),
});

async function cartWhere() {
  const user = await getCurrentUser();
  if (!user) return null; // guests cannot hold a cart — browsing is read-only
  return { userId: user.id };
}

export async function addToCartAction(input: z.input<typeof addSchema>): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      ok: false,
      error: "برای افزودن به سبد خرید ابتدا وارد حساب خود شوید.",
    };
  }
  const parsed = addSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "ورودی نامعتبر است" };
  const where = { userId: user.id };

  const artwork = await db.artwork.findUnique({ where: { id: parsed.data.artworkId } });
  if (!artwork || artwork.status !== "PUBLISHED") {
    return { ok: false, error: "این اثر در دسترس خرید نیست." };
  }
  if (artwork.stock < 1) {
    return { ok: false, error: "موجودی این اثر به پایان رسیده است." };
  }

  const existing = await db.cartItem.findFirst({
    where: { ...where, artworkId: artwork.id },
  });
  if (existing) {
    const nextQty = Math.min(existing.quantity + parsed.data.quantity, artwork.stock, 10);
    await db.cartItem.update({ where: { id: existing.id }, data: { quantity: nextQty } });
  } else {
    await db.cartItem.create({
      data: {
        userId: user.id,
        guestKey: null,
        artworkId: artwork.id,
        quantity: Math.min(parsed.data.quantity, artwork.stock),
        variant: parsed.data.variant || null,
      },
    });
  }
  revalidatePath("/");
  return { ok: true, message: "اثر به سبد خرید افزوده شد." };
}

export async function updateCartQuantityAction(
  itemId: string,
  quantity: number
): Promise<ActionResult> {
  const where = await cartWhere();
  if (!where) return { ok: false, error: "ابتدا وارد حساب خود شوید." };
  const item = await db.cartItem.findFirst({ where: { id: itemId, ...where } });
  if (!item) return { ok: false, error: "ردیف سبد یافت نشد." };
  if (quantity <= 0) {
    await db.cartItem.delete({ where: { id: item.id } });
  } else {
    const artwork = await db.artwork.findUnique({ where: { id: item.artworkId } });
    if (!artwork || artwork.status !== "PUBLISHED" || artwork.stock < 1) {
      await db.cartItem.delete({ where: { id: item.id } });
      revalidatePath("/");
      return { ok: false, error: "این کالا ناموجود شده و از سبد خرید حذف شد." };
    }
    const max = Math.min(artwork.stock, 10);
    await db.cartItem.update({ where: { id: item.id }, data: { quantity: Math.min(quantity, max) } });
  }
  revalidatePath("/");
  return { ok: true };
}

export async function removeCartItemAction(itemId: string): Promise<ActionResult> {
  const where = await cartWhere();
  if (!where) return { ok: false, error: "ابتدا وارد حساب خود شوید." };
  const item = await db.cartItem.findFirst({ where: { id: itemId, ...where } });
  if (!item) return { ok: false, error: "ردیف سبد یافت نشد." };
  await db.cartItem.delete({ where: { id: item.id } });
  revalidatePath("/");
  return { ok: true, message: "اثر از سبد حذف شد." };
}

export async function toggleFavoriteAction(artworkId: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      ok: false,
      error: "برای ذخیره علاقه‌مندی‌ها ابتدا وارد حساب شوید.",
    };
  }
  const existing = await db.favorite.findUnique({
    where: { userId_artworkId: { userId: user.id, artworkId } },
  });
  if (existing) {
    await db.favorite.delete({ where: { id: existing.id } });
    return { ok: true, message: "از علاقه‌مندی‌ها حذف شد." };
  }
  await db.favorite.create({ data: { userId: user.id, artworkId } });
  return { ok: true, message: "به علاقه‌مندی‌ها افزوده شد." };
}

const reviewSchema = z.object({
  artworkId: z.string().min(1),
  rating: z.coerce.number().int().min(1, "امتیاز بین ۱ تا ۵ است").max(5, "امتیاز بین ۱ تا ۵ است"),
  comment: z
    .string()
    .trim()
    .min(5, "متن دیدگاه باید دست‌کم ۵ نویسه باشد")
    .max(1000, "متن دیدگاه حداکثر ۱۰۰۰ نویسه است"),
});

/** Post a buyer review — login required (guests can never comment). */
export async function createReviewAction(
  input: z.input<typeof reviewSchema>
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "برای ثبت دیدگاه ابتدا وارد حساب خود شوید." };
  }
  if (!rateLimit(`review:${user.id}`, 5, 300_000)) {
    return { ok: false, error: "تعداد دیدگاه‌های ارسالی بیش از حد مجاز است؛ بعداً تلاش کنید." };
  }
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "ورودی نامعتبر است" };
  }
  const artwork = await db.artwork.findUnique({
    where: { id: parsed.data.artworkId },
    select: { id: true, status: true, sellerId: true, title: true, code: true },
  });
  if (!artwork || artwork.status !== "PUBLISHED") {
    return { ok: false, error: "این اثر در دسترس نیست." };
  }
  await db.$transaction(async (tx) => {
    await tx.review.create({
      data: {
        artworkId: artwork.id,
        userId: user.id,
        rating: parsed.data.rating,
        comment: parsed.data.comment,
      },
    });
    const agg = await tx.review.aggregate({
      where: { artworkId: artwork.id },
      _avg: { rating: true },
      _count: { rating: true },
    });
    await tx.artwork.update({
      where: { id: artwork.id },
      data: {
        rating: Math.round((agg._avg.rating ?? 0) * 10) / 10,
        ratingCount: agg._count.rating,
      },
    });
  });
  invalidatePublicCatalog();
  revalidatePath("/");
  await notifyAdmins({
    icon: "chat",
    title: "دیدگاه جدید ثبت شد",
    body: `دیدگاهی با امتیاز ${parsed.data.rating} از ۵ برای اثر «${artwork.title}» (${artwork.code}) ثبت شد.`,
    linkView: "admin",
  });
  await notifySeller(artwork.sellerId, {
    icon: "rate_review",
    title: "دیدگاه جدید برای اثر شما",
    body: `کاربر ${user.name} برای اثر «${artwork.title}» امتیاز ${parsed.data.rating} از ۵ ثبت کرد.`,
    linkView: "artworks",
  });
  return { ok: true, message: "دیدگاه شما ثبت شد. سپاس از همراهی‌تان." };
}

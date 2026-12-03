"use server";

import { z } from "zod";
import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { invalidatePublicCatalog } from "@/lib/data";
import { notifyAdmins, notifySeller } from "@/lib/notifications";
import type { ActionResult } from "@/lib/actions/auth";

/**
 * Membership plans (پلن‌های عضویت) — SELLER-ONLY product.
 *
 * Buyers never see or buy plans: the ladder lives in the workshop dashboard
 * and is bought directly from there (demo gateway, clearly labeled). The
 * admin is the editor of the ladder itself — every field including the
 * per-plan feature list can be changed from the admin panel.
 *
 * The «ارسال رایگان بیمه‌شده ریشه» shipping perk is NOT part of any plan —
 * it is a one-time first-purchase incentive for buyers (see orders.ts).
 */

// Demo duration by plan id (months) — matches the seeded ladder.
const PLAN_MONTHS: Record<string, number> = {
  free: 0,
  bronze: 3,
  silver: 6,
  gold: 12,
};

export async function purchasePlanAction(planId: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "ابتدا وارد حساب خود شوید." };
  if (user.role !== "ARTISAN") {
    return {
      ok: false,
      error: "پلن‌های عضویت مخصوص کارگاه‌ها و فروشندگان است؛ خریداران به آن نیازی ندارند.",
    };
  }

  const plan = await db.subscriptionPlan.findUnique({ where: { id: planId } });
  if (!plan) return { ok: false, error: "پلن مورد نظر یافت نشد." };

  if (plan.id === user.planId) {
    return { ok: false, error: "این پلن هم‌اکنون پلن فعال کارگاه شماست." };
  }

  if (plan.price === 0) {
    // Switching (down) to the free ladder is always possible — no payment.
    await db.user.update({ where: { id: user.id }, data: { planId: plan.id } });
    await db.auditLog.create({
      data: {
        actor: user.phone ?? user.email ?? user.name,
        action: "PLAN_SWITCH_FREE",
        target: plan.title,
        detail: `کارگاه به ${plan.title} تغییر یافت`,
      },
    });
    await notifySeller(user.id, {
      icon: "card_membership",
      title: "پلن کارگاه تغییر کرد",
      body: `پلن فعال کارگاه شما اکنون «${plan.title}» است. برای دسترسی به ویژگی‌های بیشتر می‌توانید هر زمان از همین بخش ارتقا دهید.`,
      linkView: "dashboard",
    });
    invalidatePublicCatalog();
    revalidatePath("/");
    return { ok: true, message: `پلن کارگاه شما به «${plan.title}» تغییر کرد.` };
  }

  const months = PLAN_MONTHS[plan.id] ?? 1;
  const paidAt = new Date();
  const expiresAt = new Date(paidAt.getTime() + months * 30 * 24 * 60 * 60 * 1000);
  const reference = `DEMO-SUB-${randomBytes(6).toString("hex").toUpperCase()}`;

  const purchase = await db.planPurchase.create({
    data: {
      sellerId: user.id,
      planId: plan.id,
      amount: plan.price,
      status: "ACTIVE",
      method: "DEMO_GATEWAY",
      reference,
      paidAt,
      expiresAt,
    },
  });

  await db.user.update({ where: { id: user.id }, data: { planId: plan.id } });
  await db.ledgerEntry.create({
    data: {
      sellerId: user.id,
      kind: "SUBSCRIPTION",
      amount: -plan.price,
      status: "CLEARED",
      detail: `خرید ${plan.title} (درگاه نمایشی) — شناسه تراکنش ${purchase.id}`,
    },
  });
  await db.auditLog.create({
    data: {
      actor: user.phone ?? user.email ?? user.name,
      action: "PLAN_PURCHASED",
      target: plan.title,
      detail: `${user.shopTitle ?? user.name} • مبلغ ${plan.price} تومان • ${reference}`,
    },
  });
  await notifySeller(user.id, {
    icon: "workspace_premium",
    title: "پلن عضویت کارگاه فعال شد",
    body: `«${plan.title}» با موفقیت خریداری و فعال شد (درگاه پرداخت نمایشی، شماره پیگیری ${reference}). اعتبار تا پایان ${months} ماه.`,
    linkView: "dashboard",
  });
  await notifyAdmins({
    icon: "card_membership",
    title: "خرید پلن عضویت جدید",
    body: `کارگاه «${user.shopTitle ?? user.name}» پلن «${plan.title}» را خریداری کرد.`,
    linkView: "admin",
  });

  invalidatePublicCatalog();
  revalidatePath("/");
  return {
    ok: true,
    message: `«${plan.title}» فعال شد؛ پشتیبانی و ویژگی‌های این پلن از همین لحظه در دسترس کارگاه شماست.`,
  };
}

const featureSchema = z
  .array(z.string().trim().min(1).max(120))
  .max(12, "حداکثر ۱۲ ویژگی برای هر پلن مجاز است.");

const updatePlanSchema = z.object({
  planId: z.string().min(1),
  title: z.string().trim().min(2).max(80),
  tag: z.string().trim().max(60).optional().nullable(),
  price: z.number().int().min(0).max(2_000_000_000),
  unit: z.string().trim().min(1).max(60),
  artworks: z.string().trim().min(1).max(80),
  support: z.string().trim().min(1).max(120),
  discount: z.string().trim().max(80),
  features: featureSchema,
  highlight: z.boolean(),
  order: z.number().int().min(0).max(9),
});

export type UpdatePlanInput = z.input<typeof updatePlanSchema>;

export async function updatePlanAction(input: UpdatePlanInput): Promise<ActionResult> {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { ok: false, error: "این عملیات نیازمند دسترسی مدیریت است." };
  }

  const parsed = updatePlanSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: `داده ارسالی نامعتبر است: ${issue?.message ?? "خطای ناشناخته"}` };
  }
  const data = parsed.data;

  const plan = await db.subscriptionPlan.findUnique({ where: { id: data.planId } });
  if (!plan) return { ok: false, error: "پلن مورد نظر یافت نشد." };

  await db.subscriptionPlan.update({
    where: { id: plan.id },
    data: {
      title: data.title,
      tag: data.tag ?? null,
      price: data.price,
      unit: data.unit,
      artworks: data.artworks,
      support: data.support,
      discount: data.discount,
      features: JSON.stringify(data.features),
      highlight: data.highlight,
      order: data.order,
    },
  });

  await db.auditLog.create({
    data: {
      actor: admin.phone ?? admin.email ?? admin.name,
      action: "PLAN_UPDATED",
      target: data.title,
      detail: `پلن «${plan.title}» ویرایش شد؛ قیمت ${data.price} تومان، ${data.features.length} ویژگی، ترتیب ${data.order}`,
    },
  });

  invalidatePublicCatalog();
  revalidatePath("/");
  return { ok: true, message: `پلن «${data.title}» ذخیره شد.` };
}

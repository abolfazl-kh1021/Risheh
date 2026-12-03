import { db } from "@/lib/db";

/**
 * 3D Studio permission helpers (server-side).
 *
 * PRODUCT DECISION (updated 2026-12-03): the 360° model program is a
 * GOLD-plan exclusive — only artworks of workshops holding the GOLD plan may
 * receive a 3D model and show any 360° control on the storefront.
 * Free/Bronze/Silver workshops' products are never modeled. The check is
 * enforced on every admin API call AND on the storefront data attachment;
 * the UI lock is only cosmetic.
 */

export const ADVANCED_PLAN_IDS = ["gold"] as const;

export function sellerHasAdvancedPlan(planId: string | null | undefined): boolean {
  return !!planId && (ADVANCED_PLAN_IDS as readonly string[]).includes(planId);
}

export const PLAN_FA: Record<string, string> = {
  free: "رایگان",
  bronze: "برنزی",
  silver: "نقره‌ای",
  gold: "طلایی",
};

/**
 * True when the given product may receive a 3D model:
 * product exists, is not archived, and its workshop holds the Gold plan.
 */
export async function checkProduct3dEligibility(
  productId: string
): Promise<{ ok: true; sellerName: string; planId: string } | { ok: false; error: string }> {
  const product = await db.artwork.findUnique({
    where: { id: productId },
    include: { seller: { select: { name: true, shopTitle: true, planId: true } } },
  });
  if (!product) return { ok: false, error: "محصول مورد نظر یافت نشد." };
  if (product.status === "ARCHIVED") {
    return { ok: false, error: "محصولات آرشیوشده قابل مدل‌سازی نیستند." };
  }
  if (!sellerHasAdvancedPlan(product.seller.planId)) {
    const planName = product.seller.planId
      ? (PLAN_FA[product.seller.planId] ?? product.seller.planId)
      : "بدون پلن";
    return {
      ok: false,
      error: `نمای ۳۶۰ درجه ویژه آثار کارگاه‌های دارای پلن طلایی است؛ پلن فعلی این کارگاه «${planName}» است.`,
      // Gold-only: the 360° program is the flagship benefit of the Gold plan.
    };
  }
  return {
    ok: true,
    sellerName: product.seller.shopTitle ?? product.seller.name,
    planId: product.seller.planId ?? "free",
  };
}

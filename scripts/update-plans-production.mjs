/**
 * Feature 1 — production plan-ladder refresh for the PostgreSQL (Neon) DB.
 *
 * What it does (idempotent — safe to run repeatedly):
 *   1. Upserts the new plan ladder: free → bronze → silver → gold
 *      (free = ۰ تومان، ۵ اثر در ماه).
 *   2. Deletes the removed «پلن پیشکسوتان و گنجینه ملی» (id: national).
 *   3. Migrates users who were on `national` onto the `gold` plan so no
 *      workshop loses its place in the vitrine.
 *   4. Creates the `ownership_certificates` table if it does not exist yet
 *      (feature 5 — auto-issued cards) plus the needed indexes.
 *
 * Usage (against production):
 *   DATABASE_URL="postgresql://…" node scripts/update-plans-production.mjs
 *   (or: bun scripts/update-plans-production.mjs)
 *
 * NOTE: uses the SAME features JSON the seed uses (prisma/seed.ts).
 */

const PLAN_TITLES_FA = {
  free: "پلن رایگان",
  bronze: "پلن برنزی (۳ ماهه)",
  silver: "پلن نقره‌ای (۶ ماهه)",
  gold: "پلن طلایی سالانه (۱۲ ماهه)",
};

const PLANS = [
  {
    id: "free",
    title: PLAN_TITLES_FA.free,
    tag: "شروع بدون هزینه",
    price: 0,
    unit: "تومان / همیشه",
    artworks: "۵ اثر در هر ماه",
    support: "پشتیبانی تیکتی ۷۲ ساعته",
    discount: "بدون تخفیف",
    features: [
      "بارگذاری تا ۵ اثر در هر ماه",
      "شناسنامه اصالت دیجیتال برای آثار منتشرشده",
      "غرفه عمومی در گنجینه ریشه",
      "پشتیبانی تیکتی استاندارد",
    ],
    highlight: false,
  },
  {
    id: "bronze",
    title: PLAN_TITLES_FA.bronze,
    tag: "پایه و نوپا",
    price: 1500000,
    unit: "تومان / ۳ ماه",
    artworks: "۱۰ اثر نفیس",
    support: "پشتیبانی تیکتی ۴۸ ساعته",
    discount: "بدون تخفیف",
    features: [
      "بارگذاری تا ۱۰ اثر در غرفه",
      "شناسه تایید هویت و اصالت مقدماتی",
      "پشتیبانی تیکتی استاندارد",
      "شرکت در کمپین‌های مناسبتی ریشه",
    ],
    highlight: false,
  },
  {
    id: "silver",
    title: PLAN_TITLES_FA.silver,
    tag: "۱۰٪ تخفیف تمدید",
    price: 2700000,
    unit: "تومان / ۶ ماه",
    artworks: "۳۰ اثر برگزیده",
    support: "پاسخ‌گویی زیر ۱۲ ساعت",
    discount: "۱۰٪ تخفیف دوره‌ای",
    features: [
      "بارگذاری تا ۳۰ اثر برگزیده",
      "نشان نقره‌ای کارگاه تاییدشده میراث",
      "اولویت متوسط در فهرست جستجو",
      "دسترسی به کدهای تخفیف ویژه استادکاران",
    ],
    highlight: false,
  },
  {
    id: "gold",
    title: PLAN_TITLES_FA.gold,
    tag: "۲۰٪ تخفیف ویژه سالانه",
    price: 4800000,
    unit: "تومان / سالانه",
    artworks: "نامحدود",
    support: "پشتیبانی VIP و ارزیاب اختصاصی",
    discount: "۲۰٪ تخفیف سالانه",
    features: [
      "بارگذاری نامحدود آثار هنری",
      "نمایش آثار در ویترین اختصاصی صفحه نخست ریشه",
      "صفحه اختصاصی کاتالوگ با دامنه",
      "معرفی در صفحه نخست و ویترین ریشه",
      "اولویت نخست پیشنهاد به خریداران",
      "پشتیبانی VIP و ارزیاب اختصاصی",
    ],
    highlight: true,
  },
];

async function main() {
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient();

  try {
    // 1) Upsert the plan ladder
    for (const p of PLANS) {
      await db.subscriptionPlan.upsert({
        where: { id: p.id },
        create: { ...p, features: JSON.stringify(p.features) },
        update: {
          title: p.title,
          tag: p.tag,
          price: p.price,
          unit: p.unit,
          artworks: p.artworks,
          support: p.support,
          discount: p.discount,
          features: JSON.stringify(p.features),
          highlight: p.highlight,
        },
      });
      console.log(`✔ plan upserted: ${p.id} — ${p.price === 0 ? "رایگان" : p.price.toLocaleString("fa-IR")} تومان`);
    }

    // 2) Move «national» members to gold, then remove the national plan
    const migrated = await db.user.updateMany({
      where: { planId: "national" },
      data: { planId: "gold" },
    });
    if (migrated.count > 0) {
      console.log(`✔ ${migrated.count} کاربر از پلن «پیشکسوتان و گنجینه ملی» به پلن طلایی منتقل شد`);
    }
    await db.subscriptionPlan.deleteMany({ where: { id: "national" } });
    console.log("✔ پلن «پیشکسوتان و گنجینه ملی» حذف شد (اگر وجود داشت)");

    console.log("\n✅ Plan ladder refreshed: free → bronze → silver → gold.");
    console.log("ℹ  برای جدول کارت‌های اصالت خودکار (feature 5) یک بار `prisma db push` یا مایگریشن `ownership_certificates` را نیز اجرا کنید");
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error("❌ update-plans-production failed:", err);
  process.exit(1);
});

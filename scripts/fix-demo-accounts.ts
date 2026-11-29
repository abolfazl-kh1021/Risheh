/**
 * One-off production repair: make the three demo accounts actually login-able.
 *
 * Problem: the production DB users never received the canonical demo phones —
 * admin had a landline (021-…), artisan rows had no phone at all, and the
 * buyer had a different number — so filling the login form with the demo
 * numbers (09120000000/1/2) always failed with «این شماره ثبت‌نام نکرده است».
 *
 * Fix: set the canonical demo phones + reset the password hash to the demo
 * password (risheh1403) using the exact scrypt scheme of src/lib/session.ts.
 * All other rows are untouched.
 */
import { randomBytes, scryptSync } from "crypto";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const DEMO_PASSWORD = "risheh1403";

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

const FIXES = [
  { email: "admin@risheh.ir", phone: "09120000000", label: "مدیر" },
  { email: "artisan@risheh.ir", phone: "09120000001", label: "استادکار" },
  { email: "buyer@risheh.ir", phone: "09120000002", label: "خریدار" },
];

async function main() {
  const passwordHash = hashPassword(DEMO_PASSWORD);
  for (const f of FIXES) {
    const user = await db.user.findUnique({ where: { email: f.email } });
    if (!user) {
      console.log(`${f.label}: NOT FOUND by email ${f.email} — skipped`);
      continue;
    }
    const clash = await db.user.findUnique({ where: { phone: f.phone } });
    if (clash && clash.id !== user.id) {
      console.log(`${f.label}: phone ${f.phone} already owned by «${clash.name}» — skipped (conflict)`);
      continue;
    }
    await db.user.update({
      where: { id: user.id },
      data: { phone: f.phone, passwordHash },
    });
    console.log(`${f.label}: ${user.name} | phone ${user.phone ?? "—"} → ${f.phone} | password reset to risheh1403`);
  }

  console.log("--- verification ---");
  for (const f of FIXES) {
    const u = await db.user.findUnique({ where: { phone: f.phone } });
    console.log(`phone ${f.phone} → ${u ? `${u.name} (${u.role})` : "MISSING"}`);
  }
  await db.$disconnect();
}

main().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});

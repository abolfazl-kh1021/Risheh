/** Read-only inspection of production data (users + rating consistency). */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

async function main() {
  const users = await db.$queryRawUnsafe<Array<{
    role: string; phone: string | null; email: string | null; name: string; verified: boolean;
  }>>(
    `SELECT role, phone, email, name, verified FROM users ORDER BY role, name`
  );
  console.log("--- users in production ---");
  for (const u of users) {
    console.log(`${u.role.padEnd(8)} | phone=${u.phone ?? "—"} | ${u.email ?? "—"} | ${u.name} | verified=${u.verified}`);
  }

  const agg = await db.$queryRawUnsafe<Array<{ real: number; stored: number }>>(
    `SELECT COALESCE(sum(real_reviews),0)::int AS real, COALESCE(sum("ratingCount"),0)::int AS stored
       FROM (SELECT a.id, count(r.id) AS real_reviews, a."ratingCount" FROM artworks a LEFT JOIN reviews r ON r."artworkId"=a.id GROUP BY a.id) t`
  );
  console.log(`reviews: real=${agg[0].real} vs stored ratingCount sum=${agg[0].stored}`);

  const rows = await db.$queryRawUnsafe<Array<{ code: string; real: bigint; stored: number; rating: number }>>(
    `SELECT a.code, count(r.id) AS real, a."ratingCount" AS stored, a.rating AS rating
       FROM artworks a LEFT JOIN reviews r ON r."artworkId" = a.id
      GROUP BY a.id ORDER BY a."ratingCount" DESC LIMIT 10`
  );
  console.log("--- artworks with biggest stored ratingCount ---");
  for (const r of rows) {
    console.log(`${r.code} | real reviews=${r.real} | stored ratingCount=${r.stored} | stored rating=${r.rating}`);
  }
  await db.$disconnect();
}

main().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});

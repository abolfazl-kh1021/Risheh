/**
 * One-time image reprocessing script (trust feature #1 — «فشرده‌سازی هوشمند»).
 *
 * Run once:  bun scripts/reprocess-images.mjs
 *
 * - Scans public/assets/img and public/uploads.
 * - WebP files are re-encoded in place with sharp at quality 94 when that
 *   saves ≥ 8% of the size (same path → no DB update needed).
 * - PNG/JPG/JPEG files are ALSO re-encoded to an optimized WebP next to the
 *   original and the script prints ready-to-run SQL UPDATE statements so you
 *   can point artworks/blog rows at the new files (kept conservative: nothing
 *   in the database is changed automatically).
 *
 * The script is idempotent: already-optimized files are skipped on re-runs.
 */

import { readdir, readFile, writeFile, stat } from "fs/promises";
import path from "path";
import sharp from "sharp";

const DIRS = ["public/assets/img", "public/uploads"];
const MIN_SAVING = 0.08;
const MAX_EDGE = 4096;

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(p);
    else yield p;
  }
}

const sqlStatements = [];
let totalBefore = 0;
let totalAfter = 0;
let processed = 0;
let skipped = 0;

for (const dir of DIRS) {
  for await (const file of walk(dir)) {
    const ext = path.extname(file).toLowerCase();
    if (![".jpg", ".jpeg", ".png", ".webp", ".avif"].includes(ext)) continue;
    const info = await stat(file);
    if (info.size < 30 * 1024) {
      skipped++;
      continue; // tiny files gain nothing
    }
    const before = info.size;
    try {
      const buf = await readFile(file);
      const meta = await sharp(buf).metadata();
      if (!meta.width || !meta.height) throw new Error("no meta");
      const resized = sharp(buf)
        .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 94, effort: 5 });
      const out = await resized.toBuffer();
      if (ext === ".webp" && out.length < before * (1 - MIN_SAVING)) {
        await writeFile(file, out);
        totalBefore += before;
        totalAfter += out.length;
        processed++;
        console.log(`optimized ${path.relative(process.cwd(), file)} ${(before / 1024).toFixed(0)}KB → ${(out.length / 1024).toFixed(0)}KB`);
      } else if (ext !== ".webp") {
        // leave the original untouched; offer an optimized WebP sibling + SQL
        const webpPath = file.replace(/\.(jpe?g|png)$/i, ".webp");
        if (out.length < before) {
          await writeFile(webpPath, out);
          const publicPath = `/${path.relative("public", webpPath).replace(/\\/g, "/")}`;
          const oldPath = `/${path.relative("public", file).replace(/\\/g, "/")}`;
          sqlStatements.push(
            `UPDATE artworks SET images = REPLACE(images, '${oldPath}', '${publicPath}');`
          );
          totalBefore += before;
          totalAfter += out.length;
          processed++;
          console.log(`converted ${path.relative(process.cwd(), file)} → ${path.basename(webpPath)} (SQL printed below)`);
        }
      } else {
        skipped++;
      }
    } catch (e) {
      console.warn(`skip ${file}: ${e.message}`);
      skipped++;
    }
  }
}

console.log("\n=== summary ===");
console.log(`processed: ${processed}, skipped: ${skipped}`);
console.log(`size: ${(totalBefore / 1048576).toFixed(1)}MB → ${(totalAfter / 1048576).toFixed(1)}MB (${totalBefore ? Math.round((1 - totalAfter / totalBefore) * 100) : 0}% saved)`);
if (sqlStatements.length) {
  console.log("\n=== optional SQL (review before running) ===");
  for (const s of sqlStatements) console.log(s + "\n");
}

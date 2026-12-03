/**
 * Generate phone-portrait crops of the hero carousel banners.
 *
 * The desktop banners are 1600x901 landscape (subject LEFT, copy space RIGHT).
 * On phones the carousel box is ~366x420 (portrait), so `object-cover` keeps
 * only ~45% of the banner width and the artwork/composition collapses.
 *
 * Fix: crop a 700x901 portrait window centred on each banner's subject and
 * ship it as `hero-N-mobile.webp`. The carousel swaps to this source below
 * the `sm` breakpoint via `<picture>`, so phones show the subject full-frame
 * while md+/desktop keep the untouched landscape banner.
 *
 * Run: bun scripts/make-hero-portraits.mjs
 */
import sharp from "sharp";

// Left edge of the portrait window per banner (subject position differs —
// chosen by visually inspecting each banner).
const JOBS = [
  { name: "hero-1", left: 100 }, // enamelled vase + plate + pomegranate bowl
  { name: "hero-2", left: 80 },  // vase + QR authenticity tag + phone
  { name: "hero-3", left: 0 },   // arch + lantern + vase + plate + chest
  { name: "hero-4", left: 120 }, // master artisan painting a bowl
  { name: "hero-5", left: 140 }, // phone with Risheh app + gold swirls
];

const WIDTH = 700; // portrait window ≈ 3:4
const DIR = "public/assets/img/hero";

for (const { name, left } of JOBS) {
  const src = `${DIR}/${name}.webp`;
  const meta = await sharp(src).metadata();
  const width = Math.min(WIDTH, meta.width - left);
  const out = `${DIR}/${name}-mobile.webp`;
  await sharp(src)
    .extract({ left, top: 0, width, height: meta.height })
    .webp({ quality: 82 })
    .toFile(out);
  console.log(`✓ ${out}  (${width}x${meta.height}, from x=${left})`);
}

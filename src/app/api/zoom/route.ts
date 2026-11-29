import { NextRequest, NextResponse } from "next/server";
import { readFile } from "fs/promises";
import path from "path";
import sharp from "sharp";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Deep-zoom tile server (trust feature #2 — «زوم تکه‌تکه»).
 *
 *  - Serves 256px WebP tiles of an artwork image as a small pyramid.
 *  - The source image is CAPPED at MAX_EDGE px before tiling, so the full
 *    resolution of the original photograph can never leak (requirement:
 *    «حداکثر سطح زوم معادل ۲۰۰۰ تا ۲۵۰۰px»).
 *  - Tiles are produced on demand with sharp and cached by the browser.
 */

const TILE = 256;
const MAX_EDGE = 2048; // never serve/zoom beyond this resolution
const ALLOWED_PREFIXES = ["/assets/img/", "/uploads/"];

function isSafeRelPath(p: string): boolean {
  if (!p.startsWith("/") || p.includes("..") || p.includes("\\")) return false;
  return ALLOWED_PREFIXES.some((pre) => p.startsWith(pre));
}

async function loadImagePath(artworkId: string, index: number): Promise<string | null> {
  const artwork = await db.artwork.findUnique({
    where: { id: artworkId },
    select: { images: true, status: true },
  });
  if (!artwork || (artwork.status !== "PUBLISHED" && artwork.status !== "SOLD")) return null;
  let images: string[] = [];
  try {
    images = JSON.parse(artwork.images || "[]") as string[];
  } catch {
    return null;
  }
  const rel = images[index];
  return rel && isSafeRelPath(rel) ? rel : null;
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const art = sp.get("art") ?? "";
  const imgIdx = Number(sp.get("img") ?? "0");

  const rel = await loadImagePath(art, imgIdx);
  if (!rel) {
    return NextResponse.json({ ok: false, error: "تصویر یافت نشد." }, { status: 404 });
  }
  const abs = path.join(process.cwd(), "public", rel);
  let src: Buffer;
  try {
    src = await readFile(abs);
  } catch {
    return NextResponse.json({ ok: false, error: "فایل تصویر خوانده نشد." }, { status: 404 });
  }

  try {
    const image = sharp(src, { failOn: "error", limitInputPixels: 40000 * 40000 });
    const meta = await image.metadata();
    if (!meta.width || !meta.height) throw new Error("meta");
    const scale = Math.min(1, MAX_EDGE / Math.max(meta.width, meta.height));
    const baseW = Math.round(meta.width * scale);
    const baseH = Math.round(meta.height * scale);
    const maxLevel = Math.max(0, Math.ceil(Math.log2(Math.max(baseW, baseH) / TILE)));

    // ---- metadata request ----
    if (sp.get("meta") === "1") {
      return NextResponse.json(
        { ok: true, width: baseW, height: baseH, maxLevel, tileSize: TILE },
        { headers: { "Cache-Control": "public, max-age=3600" } }
      );
    }

    // ---- tile request ----
    const z = Number(sp.get("z") ?? "0");
    const x = Number(sp.get("x") ?? "0");
    const y = Number(sp.get("y") ?? "0");
    if (
      !Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) ||
      z < 0 || z > maxLevel || x < 0 || y < 0
    ) {
      return NextResponse.json({ ok: false, error: "مختصات کاشی نامعتبر است." }, { status: 400 });
    }
    const levelW = Math.ceil(baseW / 2 ** (maxLevel - z));
    const levelH = Math.ceil(baseH / 2 ** (maxLevel - z));
    const tilesX = Math.ceil(levelW / TILE);
    const tilesY = Math.ceil(levelH / TILE);
    if (x >= tilesX || y >= tilesY) {
      return NextResponse.json({ ok: false, error: "کاشی خارج از محدوده است." }, { status: 400 });
    }

    const s = 2 ** (maxLevel - z); // level→base scale
    const left = Math.floor(x * TILE * s);
    const top = Math.floor(y * TILE * s);
    const width = Math.min(Math.ceil(TILE * s), baseW - left);
    const height = Math.min(Math.ceil(TILE * s), baseH - top);
    if (width <= 0 || height <= 0) {
      return NextResponse.json({ ok: false, error: "کاشی خارج از محدوده است." }, { status: 400 });
    }

    const outW = Math.min(TILE, Math.ceil(width / s));
    const outH = Math.min(TILE, Math.ceil(height / s));

    // Crop directly from the ORIGINAL at source coordinates (left/scale …) so
    // we never re-encode the whole image on every tile request.
    const srcLeft = Math.min(meta.width - 1, Math.round(left / scale));
    const srcTop = Math.min(meta.height - 1, Math.round(top / scale));
    const srcW = Math.max(1, Math.min(meta.width - srcLeft, Math.ceil(width / scale)));
    const srcH = Math.max(1, Math.min(meta.height - srcTop, Math.ceil(height / scale)));

    const tile = await sharp(src, { failOn: "error", limitInputPixels: 40000 * 40000 })
      .extract({ left: srcLeft, top: srcTop, width: srcW, height: srcH })
      .resize(outW, outH, { fit: "fill" })
      .webp({ quality: 80 })
      .toBuffer();

    return new NextResponse(new Uint8Array(tile), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "public, max-age=604800, immutable",
      },
    });
  } catch {
    return NextResponse.json({ ok: false, error: "ساخت کاشی ناموفق بود." }, { status: 500 });
  }
}

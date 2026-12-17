import { NextRequest, NextResponse } from "next/server";
import { readFile } from "fs/promises";
import path from "path";
import sharp from "sharp";
import { db } from "@/lib/db";
import { createImageKitSignedUrl } from "@/lib/image-studio/imagekit";
import { readStudioBinaryBuffer } from "@/lib/studio-binary-storage";

export const runtime = "nodejs";
export const maxDuration = 30;

const TILE = 512;
const MAX_EDGE = 4096;
const MAX_SOURCE_BYTES = 40 * 1024 * 1024;
const ALLOWED_PREFIXES = ["/assets/img/", "/uploads/"];
const STUDIO_ASSET_RE = /^\/api\/image-studio\/assets\/([A-Za-z0-9_-]+)\/image(?:\?.*)?$/;

function isSafeRelPath(value: string): boolean {
  if (!value.startsWith("/") || value.includes("..") || value.includes("\\")) return false;
  return ALLOWED_PREFIXES.some((prefix) => value.startsWith(prefix));
}

async function loadImageSource(artworkId: string, index: number): Promise<Buffer | null> {
  const artwork = await db.artwork.findUnique({
    where: { id: artworkId },
    select: { images: true, status: true },
  });
  if (!artwork || (artwork.status !== "PUBLISHED" && artwork.status !== "SOLD")) return null;

  let images: string[];
  try { images = JSON.parse(artwork.images || "[]") as string[]; }
  catch { return null; }
  const rel = images[index];
  if (!rel) return null;

  const match = rel.match(STUDIO_ASSET_RE);
  if (match) {
    const asset = await db.imageStudioAsset.findUnique({
      where: { id: match[1] },
      select: { artworkId: true, status: true, selectedVariant: true, originalFileId: true, processedFileId: true, originalFilePath: true, processedFilePath: true },
    });
    if (!asset || asset.artworkId !== artworkId || asset.status !== "APPROVED") return null;
    const fileId = asset.selectedVariant === "ORIGINAL" ? asset.originalFileId : asset.processedFileId;
    if (fileId) {
      const stored = await db.studioBinaryAsset.findUnique({ where: { id: fileId }, select: { data: true, blobPathname: true, contentType: true, byteSize: true } });
      if (stored && stored.byteSize <= MAX_SOURCE_BYTES && (stored.blobPathname || stored.data)) {
        const bytes = await readStudioBinaryBuffer(stored);
        return bytes.length > 0 && bytes.length <= MAX_SOURCE_BYTES ? bytes : null;
      }
    }

    // Backward compatibility for already-approved files uploaded before the
    // internal storage migration. New uploads never take this branch.
    const filePath = asset.selectedVariant === "ORIGINAL" ? asset.originalFilePath : asset.processedFilePath;
    if (!filePath) return null;
    try {
      const signedUrl = createImageKitSignedUrl(filePath, 300);
      const response = await fetch(signedUrl, { cache: "no-store" });
      if (!response.ok || !response.headers.get("content-type")?.toLowerCase().startsWith("image/")) return null;
      const length = Number(response.headers.get("content-length") || 0);
      if (length > MAX_SOURCE_BYTES) return null;
      const bytes = Buffer.from(await response.arrayBuffer());
      return bytes.length > 0 && bytes.length <= MAX_SOURCE_BYTES ? bytes : null;
    } catch { return null; }
  }

  if (!isSafeRelPath(rel)) return null;
  try {
    const source = await readFile(path.join(process.cwd(), "public", rel));
    return source.length <= MAX_SOURCE_BYTES ? source : null;
  } catch { return null; }
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const artworkId = sp.get("art") ?? "";
  const imageIndex = Number(sp.get("img") ?? "0");
  if (!artworkId || !Number.isInteger(imageIndex) || imageIndex < 0 || imageIndex > 7) {
    return NextResponse.json({ ok: false, error: "شناسه محصول یا تصویر نامعتبر است." }, { status: 400 });
  }

  const source = await loadImageSource(artworkId, imageIndex);
  if (!source) return NextResponse.json({ ok: false, error: "تصویر تاییدشده برای بزرگ‌نمایی پیدا نشد." }, { status: 404 });

  try {
    const image = sharp(source, { failOn: "error", limitInputPixels: 40000 * 40000 });
    const meta = await image.metadata();
    if (!meta.width || !meta.height) throw new Error("invalid image metadata");

    // Downscale oversized sources to 4K, never upscale smaller originals.
    const scale = Math.min(1, MAX_EDGE / Math.max(meta.width, meta.height));
    const baseW = Math.max(1, Math.round(meta.width * scale));
    const baseH = Math.max(1, Math.round(meta.height * scale));
    const maxLevel = Math.max(0, Math.ceil(Math.log2(Math.max(baseW, baseH) / TILE)));

    if (sp.get("meta") === "1") {
      return NextResponse.json({ ok: true, width: baseW, height: baseH, maxLevel, tileSize: TILE },
        { headers: { "Cache-Control": "public, max-age=3600" } });
    }

    const z = Number(sp.get("z") ?? "0");
    const x = Number(sp.get("x") ?? "0");
    const y = Number(sp.get("y") ?? "0");
    if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || z < 0 || z > maxLevel || x < 0 || y < 0) {
      return NextResponse.json({ ok: false, error: "مختصات کاشی نامعتبر است." }, { status: 400 });
    }

    const levelW = Math.ceil(baseW / 2 ** (maxLevel - z));
    const levelH = Math.ceil(baseH / 2 ** (maxLevel - z));
    const tilesX = Math.ceil(levelW / TILE);
    const tilesY = Math.ceil(levelH / TILE);
    if (x >= tilesX || y >= tilesY) return NextResponse.json({ ok: false, error: "کاشی خارج از محدوده است." }, { status: 400 });

    const levelScale = 2 ** (maxLevel - z);
    const left = Math.floor(x * TILE * levelScale);
    const top = Math.floor(y * TILE * levelScale);
    const width = Math.min(Math.ceil(TILE * levelScale), baseW - left);
    const height = Math.min(Math.ceil(TILE * levelScale), baseH - top);
    if (width <= 0 || height <= 0) return NextResponse.json({ ok: false, error: "کاشی خارج از محدوده است." }, { status: 400 });

    const outW = Math.min(TILE, Math.ceil(width / levelScale));
    const outH = Math.min(TILE, Math.ceil(height / levelScale));
    const srcLeft = Math.min(meta.width - 1, Math.round(left / scale));
    const srcTop = Math.min(meta.height - 1, Math.round(top / scale));
    const srcW = Math.max(1, Math.min(meta.width - srcLeft, Math.ceil(width / scale)));
    const srcH = Math.max(1, Math.min(meta.height - srcTop, Math.ceil(height / scale)));

    const tile = await sharp(source, { failOn: "error", limitInputPixels: 40000 * 40000 })
      .extract({ left: srcLeft, top: srcTop, width: srcW, height: srcH })
      .resize(outW, outH, { fit: "fill" })
      .webp({ quality: 95, effort: 5 })
      .toBuffer();

    return new NextResponse(new Uint8Array(tile), {
      headers: { "Content-Type": "image/webp", "Cache-Control": "public, max-age=3600" },
    });
  } catch {
    return NextResponse.json({ ok: false, error: "ساخت کاشی تصویر ناموفق بود." }, { status: 500 });
  }
}

import { del, put } from "@vercel/blob";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";

export const runtime = "nodejs";
export const maxDuration = 60;

// Small slices: finish reliably even on very slow upstream connections.
const CHUNK_BYTES = 1024 * 1024;
const MAX_GLB_BYTES = 250 * 1024 * 1024;
const MAX_CHUNKS = Math.ceil(MAX_GLB_BYTES / CHUNK_BYTES);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function chunkPath(fileId: string, index: number) {
  return "risheh/studio/3d-models/" + fileId + "/chunks/" + index + ".part";
}

async function isAdmin() {
  const user = await getCurrentUser();
  return Boolean(user && user.role === "ADMIN");
}

export async function POST(req: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  const fileId = req.nextUrl.searchParams.get("fileId") || "";
  const index = Number(req.nextUrl.searchParams.get("index"));
  const count = Number(req.nextUrl.searchParams.get("count"));
  if (!UUID_PATTERN.test(fileId) || !Number.isInteger(index) || !Number.isInteger(count) || count < 1 || count > MAX_CHUNKS || index < 0 || index >= count) {
    return NextResponse.json({ ok: false, error: "شناسه یا شماره قطعه معتبر نیست." }, { status: 400 });
  }
  const declaredHeader = req.headers.get("content-length");
  const declaredLength = declaredHeader === null ? null : Number(declaredHeader);
  if (declaredLength !== null && (!Number.isSafeInteger(declaredLength) || declaredLength < 1 || declaredLength > CHUNK_BYTES)) {
    return NextResponse.json({ ok: false, error: "اندازه قطعه ارسالی معتبر نیست." }, { status: 413 });
  }
  try {
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > CHUNK_BYTES || (declaredLength !== null && bytes.byteLength !== declaredLength)) {
      return NextResponse.json({ ok: false, error: "اندازه واقعی قطعه با مقدار اعلام‌شده مطابقت ندارد." }, { status: 400 });
    }
    await put(chunkPath(fileId, index), bytes, {
      access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/octet-stream",
    });
    return NextResponse.json({ ok: true, index, bytes: bytes.byteLength }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[admin-3d-chunk] store failed", { fileId, index, message: error instanceof Error ? error.message : "unknown" });
    return NextResponse.json({ ok: false, error: "ذخیره قطعه در فضای خصوصی ناموفق بود." }, { status: 502 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  const fileId = req.nextUrl.searchParams.get("fileId") || "";
  const count = Number(req.nextUrl.searchParams.get("count"));
  if (!UUID_PATTERN.test(fileId) || !Number.isInteger(count) || count < 1 || count > MAX_CHUNKS) {
    return NextResponse.json({ ok: false, error: "شناسه یا تعداد قطعه معتبر نیست." }, { status: 400 });
  }
  await Promise.all(Array.from({ length: count }, (_, index) => del(chunkPath(fileId, index)).catch(() => undefined)));
  return NextResponse.json({ ok: true });
}

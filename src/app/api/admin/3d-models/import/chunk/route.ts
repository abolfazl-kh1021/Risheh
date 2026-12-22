import { put } from "@vercel/blob";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { GLB_CHUNK_BYTES, GLB_MAX_CHUNKS, GLB_UUID, MAX_GLB_BYTES } from "@/lib/3d/glbUpload";
import { blobSize, chunkPath, deleteChunks, glbPath, storedChunks } from "@/lib/3d/glbChunkStore";

export const runtime = "nodejs";
export const maxDuration = 60;

const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function guard(req: NextRequest): Promise<{ fileId: string } | NextResponse> {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") return reply({ ok: false, error: "دسترسی مدیریتی لازم است." }, 403);
  const fileId = req.nextUrl.searchParams.get("fileId") || "";
  if (!GLB_UUID.test(fileId)) return reply({ ok: false, error: "شناسه فایل معتبر نیست." }, 400);
  return { fileId };
}

/** Resume support: which parts does the server already have? */
export async function GET(req: NextRequest) {
  const auth = await guard(req);
  if (auth instanceof NextResponse) return auth;
  const total = Number(req.nextUrl.searchParams.get("total"));
  if (!Number.isSafeInteger(total) || total < 20 || total > MAX_GLB_BYTES) {
    return reply({ ok: false, error: "حجم فایل معتبر نیست." }, 400);
  }
  try {
    const assembled = (await blobSize(glbPath(auth.fileId))) === total;
    return reply({ ok: true, assembled, stored: assembled ? [] : await storedChunks(auth.fileId, total) });
  } catch (error) {
    console.error("[admin-3d-chunk] status failed", error);
    return reply({ ok: false, error: "خواندن وضعیت بارگذاری ناموفق بود." }, 502);
  }
}

export async function POST(req: NextRequest) {
  const auth = await guard(req);
  if (auth instanceof NextResponse) return auth;
  const index = Number(req.nextUrl.searchParams.get("index"));
  const size = Number(req.nextUrl.searchParams.get("size"));
  if (!Number.isInteger(index) || index < 0 || index >= GLB_MAX_CHUNKS ||
      !Number.isInteger(size) || size < 1 || size > GLB_CHUNK_BYTES) {
    return reply({ ok: false, error: "شماره یا اندازه قطعه معتبر نیست." }, 400);
  }
  try {
    const bytes = Buffer.from(await req.arrayBuffer());
    // 408 = truncated in transit, so the browser retries this part.
    if (bytes.byteLength !== size) return reply({ ok: false, error: "قطعه ناقص دریافت شد." }, 408);
    await put(chunkPath(auth.fileId, index), bytes, {
      access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/octet-stream",
    });
    return reply({ ok: true });
  } catch (error) {
    console.error("[admin-3d-chunk] store failed", { fileId: auth.fileId, index, error: String(error) });
    return reply({ ok: false, error: "ذخیره قطعه در فضای خصوصی ناموفق بود." }, 502);
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await guard(req);
  if (auth instanceof NextResponse) return auth;
  const count = Number(req.nextUrl.searchParams.get("count"));
  if (!Number.isInteger(count) || count < 1 || count > GLB_MAX_CHUNKS) {
    return reply({ ok: false, error: "تعداد قطعه معتبر نیست." }, 400);
  }
  await deleteChunks(auth.fileId, count);
  return reply({ ok: true });
}

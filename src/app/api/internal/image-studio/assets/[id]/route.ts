import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";

export const runtime = "nodejs";

function validToken(received: string | null, expected: string): boolean {
  if (!received || !expected) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const expected = process.env.IMAGE_STUDIO_TOKEN || "";
  if (!validToken(req.headers.get("x-image-studio-token"), expected)) {
    return NextResponse.json({ ok: false, error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await context.params;
  let body: { status?: string; processedKey?: string; processedBytes?: number; errorMessage?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false }, { status: 400 }); }
  if (!["PROCESSING", "READY_FOR_REVIEW", "FAILED"].includes(body.status || "")) {
    return NextResponse.json({ ok: false, error: "Invalid status." }, { status: 400 });
  }
  if (body.processedKey && (!body.processedKey.startsWith("processed/") || !body.processedKey.endsWith(".webp"))) {
    return NextResponse.json({ ok: false, error: "Invalid object key." }, { status: 400 });
  }
  const asset = await db.imageStudioAsset.findUnique({ where: { id } });
  if (!asset) return NextResponse.json({ ok: false, error: "Asset not found." }, { status: 404 });

  // Final admin decisions must never be overwritten by a duplicate or reclaimed job.
  if (asset.status === "APPROVED" || asset.status === "REJECTED") {
    return NextResponse.json({ ok: true, ignored: true, status: asset.status });
  }
  // An old duplicate callback must not move an image back from review to processing.
  if (
    (body.status === "PROCESSING" || body.status === "FAILED") &&
    asset.status === "READY_FOR_REVIEW"
  ) {
    return NextResponse.json({ ok: true, ignored: true, status: asset.status });
  }

  await db.imageStudioAsset.update({
    where: { id },
    data: {
      status: body.status,
      processedKey: body.processedKey ?? asset.processedKey,
      processedBytes: typeof body.processedBytes === "number" ? body.processedBytes : asset.processedBytes,
      errorMessage: body.status === "FAILED" ? (body.errorMessage || "Image processing failed.") : null,
    },
  });
  return NextResponse.json({ ok: true });
}

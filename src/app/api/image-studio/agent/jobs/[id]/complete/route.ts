import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateImageStudioAgent } from "@/lib/image-studio/agent-auth";
import { assertPrivateImageKitImage, fetchImageKitFileDetails } from "@/lib/image-studio/imagekit";

export const runtime = "nodejs";

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const agentId = authenticateImageStudioAgent(req);
  if (!agentId) return NextResponse.json({ ok: false, error: "Unauthorized agent." }, { status: 401 });
  const { id } = await context.params;
  let body: { fileId?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "درخواست نامعتبر است." }, { status: 400 }); }
  if (!body.fileId) return NextResponse.json({ ok: false, error: "شناسه فایل خروجی ارسال نشده است." }, { status: 400 });

  const asset = await db.imageStudioAsset.findFirst({
    where: { id, status: "PROCESSING", agentId },
    select: { id: true },
  });
  if (!asset) return NextResponse.json({ ok: false, error: "این کار دیگر در اختیار این برنامه نیست." }, { status: 409 });

  try {
    const details = await fetchImageKitFileDetails(body.fileId);
    const verified = assertPrivateImageKitImage(details, "/risheh/processed/" + id);
    if (!verified.filePath.toLowerCase().endsWith(".webp")) {
      throw new Error("خروجی باید WebP باشد.");
    }

    const updated = await db.imageStudioAsset.updateMany({
      where: { id, status: "PROCESSING", agentId },
      data: {
        processedFileId: verified.fileId,
        processedFilePath: verified.filePath,
        processedBytes: verified.size,
        status: "READY_FOR_REVIEW",
        agentId: null,
        claimedAt: null,
        errorMessage: null,
      },
    });
    if (updated.count !== 1) return NextResponse.json({ ok: false, error: "وضعیت تصویر در حین ثبت تغییر کرد." }, { status: 409 });
    return NextResponse.json({ ok: true, status: "READY_FOR_REVIEW" });
  } catch (error) {
    console.error("[image-studio] could not verify local output:", error);
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "بررسی خروجی آپلودشده ناموفق بود." }, { status: 422 });
  }
}

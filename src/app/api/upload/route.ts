import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * The old synchronous local-filesystem uploader has been retired.
 * All new uploads must use the direct-to-R2 flow:
 * POST /api/image-studio/uploads → PUT signed R2 URL → POST /complete.
 */
export async function POST() {
  return NextResponse.json(
    {
      ok: false,
      error: "مسیر قدیمی آپلود غیرفعال شده است. لطفاً از استودیوی تصاویر هوشمند استفاده کنید.",
      code: "UPLOAD_ENDPOINT_RETIRED",
    },
    { status: 410 }
  );
}

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { readModelFile } from "@/lib/3d/storage";

export const runtime = "nodejs";

/**
 * GLB file server — the ONLY public path to a stored 3D model.
 *
 * Access rules (enforced on EVERY request, never by obscurity):
 *  - status === PUBLISHED → served publicly (this is what model-viewer loads).
 *  - any other status     → 404/403 unless the caller holds an ADMIN session
 *                            (studio preview of drafts before publishing).
 * `?download=1` adds a Content-Disposition attachment header for admins.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const model = await db.product3DModel.findUnique({
    where: { id },
    select: {
      status: true,
      modelUrl: true,
      product: { select: { seller: { select: { planId: true } } } },
    },
  });
  if (!model || !model.modelUrl) {
    return NextResponse.json({ ok: false, error: "مدل سه‌بعدی یافت نشد." }, { status: 404 });
  }

  const isPublished = model.status === "PUBLISHED";
  const isGoldWorkshop = model.product.seller.planId === "gold";
  const publiclyAvailable = isPublished && isGoldWorkshop;
  if (!publiclyAvailable) {
    const user = await getCurrentUser();
    if (!user || user.role !== "ADMIN") {
      // Drafts are private; published models also stop being public if the
      // seller no longer holds the Gold plan.
      return NextResponse.json({ ok: false, error: "این مدل برای دسترسی عمومی فعال نیست." }, { status: 403 });
    }
  }

  const buf = await readModelFile(model.modelUrl);
  if (!buf) {
    return NextResponse.json({ ok: false, error: "فایل مدل در فضای ذخیره‌سازی یافت نشد." }, { status: 404 });
  }

  const download = req.nextUrl.searchParams.get("download") === "1";
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "model/gltf-binary",
      "Content-Length": String(buf.length),
      // Re-check the current Gold entitlement on every request; do not let a
      // browser/CDN keep serving a model after a workshop is downgraded.
      "Cache-Control": "private, no-store",
      ...(download ? { "Content-Disposition": "attachment; filename=risheh-model.glb" } : {}),
    },
  });
}

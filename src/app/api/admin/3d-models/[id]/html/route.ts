import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { RUNTIME_MARKER, buildImageTo3DViewerHtml } from "@/lib/3d/viewerHtml";
import { regenerateViewerHtml } from "@/lib/3d/viewerStore";
import { createImageKitSignedUrl } from "@/lib/image-studio/imagekit";
import { readStudioBinaryBuffer } from "@/lib/studio-binary-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  }
  const { id } = await ctx.params;
  const model = await db.product3DModel.findUnique({
    where: { id },
    select: {
      id: true, productId: true, generationMethod: true, generationProvider: true, modelUrl: true, modelFileId: true,
      previewUrl: true, templateId: true, viewerHtml: true,
      product: { select: { title: true, code: true, images: true, seller: { select: { name: true, shopTitle: true } } } },
    },
  });
  if (!model) return NextResponse.json({ ok: false, error: "نسخهٔ سه‌بعدی پیدا نشد." }, { status: 404 });

  const download = req.nextUrl.searchParams.get("download") === "1";
  if (model.generationMethod === "IMAGE_TO_3D") {
    if (!model.modelUrl || !model.modelFileId) {
      return NextResponse.json({ ok: false, error: "فایل GLB این نسخه هنوز آماده نیست." }, { status: 409 });
    }
    let fallbackImage = model.previewUrl || "";
    if (!fallbackImage) {
      try { fallbackImage = (JSON.parse(model.product.images || "[]") as string[])[0] || ""; } catch { fallbackImage = ""; }
    }
    let standaloneGlb: Buffer | undefined;
    if (download) {
      try {
        const stored = await db.studioBinaryAsset.findUnique({
          where: { id: model.modelFileId },
          select: { data: true, blobPathname: true, contentType: true },
        });
        if (stored && (stored.blobPathname || stored.data)) {
          standaloneGlb = await readStudioBinaryBuffer(stored);
        } else {
          const signed = createImageKitSignedUrl(model.modelUrl, 300);
          const response = await fetch(signed, { cache: "no-store", signal: AbortSignal.timeout(60000) });
          if (!response.ok) return NextResponse.json({ ok: false, error: "دریافت فایل GLB قدیمی ناموفق بود." }, { status: 502 });
          standaloneGlb = Buffer.from(await response.arrayBuffer());
        }
        if (standaloneGlb.length < 20 || standaloneGlb.subarray(0, 4).toString("ascii") !== "glTF") {
          return NextResponse.json({ ok: false, error: "فایل GLB ذخیره‌شده معتبر نیست." }, { status: 422 });
        }
      } catch (error) {
        console.error("[3d] standalone HTML export failed:", error);
        return NextResponse.json({ ok: false, error: "آماده‌سازی فایل HTML مستقل ناموفق بود." }, { status: 502 });
      }
    }
    const html = buildImageTo3DViewerHtml({
      title: model.product.title,
      sellerName: model.product.seller.shopTitle ?? model.product.seller.name,
      productId: model.productId,
      fallbackImage,
      glbSrc: "/api/admin/3d-models/" + model.id + "/file",
      standaloneGlb,
      providerLabel: model.generationProvider || "ریشه • استودیوی سه‌بعدی",
    });
    const headers: Record<string, string> = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
    if (download) headers["Content-Disposition"] = 'attachment; filename="risheh-ai-360-' + model.product.code + '.html"';
    return new Response(html, { status: 200, headers });
  }

  if (!model.templateId) return NextResponse.json({ ok: false, error: "نسخهٔ قدیمی قالبی معتبر نیست." }, { status: 404 });
  let html = model.viewerHtml;
  if (!html) {
    try { html = await regenerateViewerHtml(model.id, req.nextUrl.origin); }
    catch (error) {
      return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "ساخت فایل ناموفق بود." }, { status: 500 });
    }
  }
  html = html.replace(RUNTIME_MARKER, download ? "" : '"/api/3d-viewer/runtime",');
  const headers: Record<string, string> = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
  if (download) headers["Content-Disposition"] = 'attachment; filename="risheh-360-' + model.product.code + '.html"';
  return new Response(html, { status: 200, headers });
}

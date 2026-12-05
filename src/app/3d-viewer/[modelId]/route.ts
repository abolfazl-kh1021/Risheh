import { db } from "@/lib/db";
import { RUNTIME_MARKER } from "@/lib/3d/viewerHtml";
import { regenerateViewerHtml } from "@/lib/3d/viewerStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NOT_FOUND = `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><title>نمای ۳۶۰ درجه در دسترس نیست</title><body style="font-family:Tahoma;display:grid;place-items:center;min-height:100vh;background:#f3f0e9"><div style="text-align:center"><p>این نمای ۳۶۰ درجه در دسترس نیست.</p><a href="/">بازگشت به ریشه</a></div></body></html>`;
const HTML = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };

/**
 * Public 360° page. Serves the stored standalone HTML ONLY when:
 * model PUBLISHED + product PUBLISHED + workshop holds the Gold plan.
 */
export async function GET(req: Request, ctx: { params: Promise<{ modelId: string }> }) {
  const { modelId } = await ctx.params;
  const model = await db.product3DModel.findUnique({
    where: { id: modelId },
    include: { product: { select: { status: true, seller: { select: { planId: true } } } } },
  });
  if (
    !model || model.status !== "PUBLISHED" || !model.templateId ||
    model.product.status !== "PUBLISHED" || model.product.seller.planId !== "gold"
  ) {
    return new Response(NOT_FOUND, { status: 404, headers: HTML });
  }

  let html = model.viewerHtml;
  if (!html) {
    try { html = await regenerateViewerHtml(model.id, new URL(req.url).origin); }
    catch { return new Response(NOT_FOUND, { status: 503, headers: HTML }); }
  }
  html = html.replace(RUNTIME_MARKER, '"/api/3d-viewer/runtime",');

  return new Response(html, {
    status: 200,
    headers: { ...HTML, "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" },
  });
}

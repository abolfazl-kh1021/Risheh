import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { RUNTIME_MARKER } from "@/lib/3d/viewerHtml";
import { regenerateViewerHtml } from "@/lib/3d/viewerStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Admin-only: open (any status) or download (?download=1) the generated standalone HTML of a version. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  const { id } = await ctx.params;
  const model = await db.product3DModel.findUnique({ where: { id }, select: { id: true, templateId: true, viewerHtml: true, product: { select: { code: true } } } });
  if (!model || !model.templateId) return NextResponse.json({ ok: false, error: "نسخه سه‌بعدی پیدا نشد." }, { status: 404 });
  let html = model.viewerHtml;
  if (!html) {
    try { html = await regenerateViewerHtml(model.id, req.nextUrl.origin); }
    catch (e) { return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "ساخت فایل ناموفق بود." }, { status: 500 }); }
  }
  const download = req.nextUrl.searchParams.get("download") === "1";
  // Downloaded copy is standalone: keep CDN sources only. Preview uses the same-origin runtime first.
  html = html.replace(RUNTIME_MARKER, download ? "" : '"/api/3d-viewer/runtime",');
  const headers: Record<string, string> = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
  if (download) headers["Content-Disposition"] = `attachment; filename="risheh-360-${model.product.code}.html"`;
  return new Response(html, { status: 200, headers });
}

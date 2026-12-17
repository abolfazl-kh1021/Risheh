import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { createImageKitSignedUrl } from "@/lib/image-studio/imagekit";
import { getStudioBinaryStream } from "@/lib/studio-binary-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  const { id } = await ctx.params;
  const model = await db.product3DModel.findUnique({
    where: { id },
    select: { generationMethod: true, modelUrl: true, modelFileId: true },
  });
  if (!model || model.generationMethod !== "IMAGE_TO_3D" || !model.modelUrl || !model.modelFileId) {
    return new Response("Not found", { status: 404 });
  }

  const stored = await db.studioBinaryAsset.findUnique({
    where: { id: model.modelFileId },
    select: { data: true, blobPathname: true, contentType: true, byteSize: true, fileName: true },
  });
  if (stored) {
    try {
      const stream = await getStudioBinaryStream(stored);
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "model/gltf-binary",
          "Content-Length": String(stored.byteSize),
          "Content-Disposition": 'inline; filename="' + stored.fileName.replace(/["\\\\]/g, "") + '"',
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error) {
      console.error("[3d] private GLB read failed:", error);
      return new Response("GLB unavailable", { status: 502 });
    }
  }

  // Read-only compatibility for models uploaded before internal DB storage.
  try {
    const upstream = await fetch(createImageKitSignedUrl(model.modelUrl, 300), { cache: "no-store", signal: AbortSignal.timeout(60000) });
    if (!upstream.ok || !upstream.body) return new Response("GLB unavailable", { status: 502 });
    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": "model/gltf-binary",
        "Content-Disposition": 'inline; filename="risheh-model.glb"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("GLB delivery failed", { status: 502 });
  }
}

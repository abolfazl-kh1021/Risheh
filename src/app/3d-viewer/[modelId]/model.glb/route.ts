import { db } from "@/lib/db";
import { createImageKitSignedUrl } from "@/lib/image-studio/imagekit";
import { getStudioBinaryStream } from "@/lib/studio-binary-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ modelId: string }> }) {
  const { modelId } = await ctx.params;
  const model = await db.product3DModel.findUnique({
    where: { id: modelId },
    include: { product: { select: { status: true, seller: { select: { planId: true } } } } },
  });
  if (
    !model ||
    model.generationMethod !== "IMAGE_TO_3D" ||
    model.status !== "PUBLISHED" ||
    !model.modelUrl ||
    !model.modelFileId ||
    model.product.status !== "PUBLISHED" ||
    model.product.seller.planId !== "gold"
  ) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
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
      console.error("[3d] private public GLB read failed:", error);
      return new Response("Model file unavailable", { status: 502 });
    }
  }

  // Old published models may still refer to ImageKit. This is a read-only
  // fallback; all new generated GLB files are stored in Risheh itself.
  try {
    const upstream = await fetch(createImageKitSignedUrl(model.modelUrl, 300), { cache: "no-store", signal: AbortSignal.timeout(60000) });
    if (!upstream.ok || !upstream.body) return new Response("Model file unavailable", { status: 502 });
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
    return new Response("Model delivery failed", { status: 502 });
  }
}

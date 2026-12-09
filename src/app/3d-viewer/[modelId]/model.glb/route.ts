import { db } from "@/lib/db";
import { createImageKitSignedUrl } from "@/lib/image-studio/imagekit";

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

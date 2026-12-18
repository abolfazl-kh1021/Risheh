import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { del, get } from "@vercel/blob";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { checkProduct3dEligibility } from "@/lib/3d/permissions";
import { uploadStudioBinary, deleteStudioBinaryBlob } from "@/lib/studio-binary-storage";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_GLB_BYTES = 250 * 1024 * 1024;
const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

type GlbStats = { meshCount: number; primitiveCount: number; hasTexture: boolean };

/**
 * Accept only a self-contained glTF 2.0 binary. Tripo exports GLB files with
 * embedded geometry/textures; rejecting external URIs keeps the resulting
 * HTML export portable and prevents a model from fetching arbitrary hosts.
 */
function inspectGlb(bytes: Buffer): GlbStats {
  if (bytes.length < 20) throw new Error("فایل خیلی کوچک است و GLB معتبر به نظر نمی‌رسد.");
  if (bytes.readUInt32LE(0) !== GLB_MAGIC) throw new Error("فایل انتخاب‌شده GLB نیست؛ فایل با امضای glTF شروع نمی‌شود.");
  if (bytes.readUInt32LE(4) !== 2) throw new Error("فقط فایل‌های GLB نسخه ۲ پشتیبانی می‌شوند.");
  const declaredLength = bytes.readUInt32LE(8);
  if (declaredLength !== bytes.length) throw new Error("اندازه ثبت‌شده در سربرگ GLB با اندازه واقعی فایل مطابقت ندارد.");

  let offset = 12;
  let json: Record<string, unknown> | null = null;
  let binaryLength = 0;
  let chunkIndex = 0;
  while (offset + 8 <= bytes.length) {
    const chunkLength = bytes.readUInt32LE(offset);
    const chunkType = bytes.readUInt32LE(offset + 4);
    offset += 8;
    if (chunkLength % 4 !== 0 || offset + chunkLength > bytes.length) {
      throw new Error("ساختار قطعه‌های داخلی GLB خراب یا ناقص است.");
    }
    if (chunkIndex === 0 && chunkType !== JSON_CHUNK) {
      throw new Error("قطعه JSON در ابتدای فایل GLB پیدا نشد.");
    }
    if (chunkType === JSON_CHUNK) {
      if (json) throw new Error("فایل GLB بیش از یک قطعه JSON دارد.");
      try {
        json = JSON.parse(bytes.subarray(offset, offset + chunkLength).toString("utf8")) as Record<string, unknown>;
      } catch {
        throw new Error("ساختار JSON داخل فایل GLB معتبر نیست.");
      }
    } else if (chunkType === BIN_CHUNK) {
      binaryLength = chunkLength;
    }
    offset += chunkLength;
    chunkIndex += 1;
  }
  if (offset !== bytes.length || !json) throw new Error("ساختار فایل GLB کامل نیست.");

  const asset = json.asset as { version?: string } | undefined;
  if (asset?.version !== "2.0") throw new Error("فایل باید از استاندارد glTF 2.0 استفاده کند.");
  const meshes = Array.isArray(json.meshes) ? json.meshes as Array<{ primitives?: Array<{ attributes?: Record<string, unknown> }> }> : [];
  const accessors = Array.isArray(json.accessors) ? json.accessors : [];
  const buffers = Array.isArray(json.buffers) ? json.buffers as Array<{ byteLength?: number; uri?: string }> : [];
  const images = Array.isArray(json.images) ? json.images as Array<{ uri?: string }> : [];

  const primitives = meshes.flatMap((mesh) => Array.isArray(mesh.primitives) ? mesh.primitives : []);
  if (!meshes.length || !primitives.length) throw new Error("هیچ هندسه سه‌بعدی قابل نمایشی در فایل پیدا نشد.");
  if (!primitives.some((primitive) => Number.isInteger(primitive.attributes?.POSITION))) {
    throw new Error("فایل GLB فاقد داده موقعیت رأس‌ها (POSITION) است.");
  }
  for (const primitive of primitives) {
    const positionAccessor = primitive.attributes?.POSITION;
    if (!Number.isInteger(positionAccessor) || Number(positionAccessor) < 0 || Number(positionAccessor) >= accessors.length) {
      throw new Error("یکی از مش‌های فایل GLB به داده هندسی معتبر متصل نیست.");
    }
  }
  if (!buffers.length || buffers.some((buffer) => !Number.isInteger(buffer.byteLength) || Number(buffer.byteLength) <= 0)) {
    throw new Error("فایل GLB فاقد بافر هندسی معتبر است.");
  }
  if (buffers.some((buffer) => buffer.uri && !buffer.uri.startsWith("data:"))) {
    throw new Error("این GLB به فایل هندسی خارجی وابسته است. از Tripo خروجی GLB با بافت و فایل‌های Embed شده بگیر.");
  }
  if (buffers.some((buffer) => !buffer.uri) && binaryLength === 0) {
    throw new Error("قطعه باینری هندسه داخل GLB پیدا نشد.");
  }
  if (images.some((image) => image.uri && !image.uri.startsWith("data:"))) {
    throw new Error("بافت‌های مدل داخل GLB جاسازی نشده‌اند. هنگام خروجی گرفتن در Tripo گزینه GLB همراه با بافت را انتخاب کن.");
  }
  const embeddedBufferBytes = buffers.reduce((sum, buffer) => sum + (Number(buffer.byteLength) || 0), 0);
  if (embeddedBufferBytes > 0 && binaryLength > 0 && embeddedBufferBytes > binaryLength) {
    throw new Error("بخشی از داده‌های هندسی GLB ناقص است.");
  }

  return { meshCount: meshes.length, primitiveCount: primitives.length, hasTexture: images.length > 0 };
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  }

  const body = await req.json().catch(() => null) as {
    productId?: string;
    imageIndex?: number;
    modelId?: string;
    fileId?: string;
  } | null;
  const productId = String(body?.productId || "").trim();
  const modelId = String(body?.modelId || "").trim();
  const fileId = String(body?.fileId || "").trim();
  const imageIndex = Number(body?.imageIndex);
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  if (!productId || !uuidPattern.test(modelId) || !uuidPattern.test(fileId) ||
      !Number.isInteger(imageIndex) || imageIndex < 0) {
    return NextResponse.json({ ok: false, error: "اطلاعات نهایی‌سازی فایل معتبر نیست." }, { status: 400 });
  }

  const existingModel = await db.product3DModel.findUnique({
    where: { id: modelId },
    select: { id: true, productId: true, modelFileId: true, status: true, version: true },
  });
  if (existingModel) {
    if (existingModel.productId !== productId || existingModel.modelFileId !== fileId) {
      return NextResponse.json({ ok: false, error: "شناسه مدل قبلاً برای فایل دیگری استفاده شده است." }, { status: 409 });
    }
    return NextResponse.json({
      ok: true, id: existingModel.id, version: existingModel.version, status: existingModel.status,
      message: "این مدل قبلاً وارد ریشه شده است.",
    }, { headers: { "Cache-Control": "no-store" } });
  }

  const eligibility = await checkProduct3dEligibility(productId);
  if (!eligibility.ok) return NextResponse.json({ ok: false, error: eligibility.error }, { status: 403 });

  const product = await db.artwork.findUnique({
    where: { id: productId },
    select: { id: true, code: true, title: true, images: true, status: true },
  });
  if (!product || product.status !== "PUBLISHED") {
    return NextResponse.json({ ok: false, error: "فقط محصول منتشرشده قابلیت دریافت مدل سه‌بعدی دارد." }, { status: 409 });
  }

  let images: string[];
  try { images = JSON.parse(product.images || "[]") as string[]; }
  catch { images = []; }
  if (imageIndex >= images.length || !images[imageIndex]) {
    return NextResponse.json({ ok: false, error: "تصویر مرجع انتخاب‌شده برای این محصول پیدا نشد." }, { status: 400 });
  }

  const active = await db.product3DModel.findFirst({
    where: { productId, generationMethod: "IMAGE_TO_3D", status: { in: ["PENDING", "PROCESSING"] } },
    select: { id: true },
  });
  if (active) return NextResponse.json({ ok: false, error: "برای این محصول یک عملیات سه‌بعدی در حال اجراست." }, { status: 409 });

  const blobPathname = "risheh/studio/3d-models/" + fileId + "/tripo-model.glb";
  try {
    const blob = await get(blobPathname, { access: "private", useCache: false });
    if (!blob || blob.statusCode !== 200 || !blob.stream) {
      return NextResponse.json({ ok: false, error: "فایل بارگذاری‌شده در فضای خصوصی ریشه پیدا نشد؛ بارگذاری را دوباره انجام بده." }, { status: 404 });
    }
    if (typeof blob.blob.size === "number" && blob.blob.size > MAX_GLB_BYTES) {
      await del(blobPathname).catch(() => undefined);
      return NextResponse.json({ ok: false, error: "حجم فایل ذخیره‌شده از سقف ۲۵۰ مگابایت بیشتر است." }, { status: 413 });
    }
    const bytes = Buffer.from(await new Response(blob.stream).arrayBuffer());
    console.info("[admin-3d-import] private GLB downloaded", {
      productId,
      modelId,
      fileId,
      byteSize: bytes.length,
    });
    if (!bytes.length || bytes.length > MAX_GLB_BYTES) {
      await del(blobPathname).catch(() => undefined);
      return NextResponse.json({ ok: false, error: "حجم فایل باید بیشتر از صفر و حداکثر ۲۵۰ مگابایت باشد." }, { status: 413 });
    }

    let stats: GlbStats;
    try {
      stats = inspectGlb(bytes);
    } catch (error) {
      console.warn("[admin-3d-import] GLB validation rejected", {
        productId,
        modelId,
        fileId,
        reason: error instanceof Error ? error.message : String(error),
      });
      await del(blobPathname).catch(() => undefined);
      return NextResponse.json({
        ok: false,
        error: error instanceof Error ? error.message : "اعتبارسنجی فایل GLB ناموفق بود.",
      }, { status: 422 });
    }

    const fileName = product.code + "-tripo-model.glb";
    const row = await db.$transaction(async (tx) => {
      const last = await tx.product3DModel.findFirst({
        where: { productId },
        orderBy: { version: "desc" },
        select: { version: true },
      });
      await tx.studioBinaryAsset.create({
        data: {
          id: fileId,
          contentType: "model/gltf-binary",
          fileName,
          byteSize: bytes.length,
          data: null,
          blobPathname,
        },
      });
      const created = await tx.product3DModel.create({
        data: {
          id: modelId,
          productId,
          templateId: null,
          imageIndex,
          modelUrl: "/3d-viewer/" + modelId + "/model.glb",
          modelFileId: fileId,
          previewUrl: images[imageIndex],
          generationMethod: "IMAGE_TO_3D",
          productType: "IMPORTED",
          status: "READY_FOR_REVIEW",
          generationProgress: 100,
          generationError: null,
          generationStage: "فایل GLB از Tripo Studio بارگذاری و اعتبارسنجی شد",
          generationAttempts: 1,
          generationAgentId: null,
          generationClaimedAt: null,
          generationProvider: "Tripo Studio • H2.5 (Free)",
          params: JSON.stringify({
            outputFormat: "glb",
            storage: "vercel-private-blob",
            importSource: "tripo-studio",
          }),
          metadata: JSON.stringify({
            source: "tripo-studio-manual",
            provider: "Tripo Studio",
            model: "H2.5",
            meshCount: stats.meshCount,
            primitiveCount: stats.primitiveCount,
            hasTexture: stats.hasTexture,
            importedBy: user.name,
            importedAt: new Date().toISOString(),
          }),
          adminNotes: null,
          rejectionReason: null,
          version: (last?.version ?? 0) + 1,
        },
      });
      await tx.auditLog.create({
        data: {
          actor: user.phone ?? user.email ?? user.name,
          action: "THREE_D_MODEL_IMPORT_TRIPO",
          target: product.code,
          detail: "Tripo Studio H2.5 • " + created.id + " • " + bytes.length + " bytes",
        },
      });
      return created;
    });

    return NextResponse.json({
      ok: true,
      id: row.id,
      version: row.version,
      status: row.status,
      meshCount: stats.meshCount,
      primitiveCount: stats.primitiveCount,
      message: "مدل GLB از Tripo وارد ریشه شد، در فضای خصوصی ذخیره شد و برای بازبینی آماده است.",
    }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[admin-3d-import] failed:", error);
    const message = error instanceof Error ? error.message : "واردکردن مدل سه‌بعدی ناموفق بود.";
    // Keep an already-uploaded blob after transient database/storage failures so
    // the admin can retry finalization without uploading the GLB again.
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}

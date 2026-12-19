import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { del, get, put } from "@vercel/blob";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { checkProduct3dEligibility } from "@/lib/3d/permissions";
import { uploadStudioBinary, deleteStudioBinaryBlob } from "@/lib/studio-binary-storage";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_GLB_BYTES = 250 * 1024 * 1024;
// Small slices: finish reliably even on very slow upstream connections.
const CHUNK_BYTES = 1024 * 1024;
const MAX_CHUNKS = Math.ceil(MAX_GLB_BYTES / CHUNK_BYTES);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

type GlbStats = { meshCount: number; primitiveCount: number; hasTexture: boolean };

/**
 * Accept only a self-contained glTF 2.0 binary. Tripo exports GLB files with
 * embedded geometry/textures; rejecting external URIs keeps the resulting
 * HTML export portable and prevents a model from fetching arbitrary hosts.
 */
const MAX_GLB_JSON_CHUNK_BYTES = 32 * 1024 * 1024;

/**
 * Validate only the GLB header, JSON chunk and following chunk header.
 * The object is already stored in private Blob, so downloading the complete
 * (up to 250 MB) model again just to inspect its metadata is unnecessary.
 */
async function inspectGlbStream(
  stream: ReadableStream<Uint8Array>,
  fileSize: number,
): Promise<GlbStats> {
  const reader = stream.getReader();
  const bufferedChunks: Buffer[] = [];
  let bufferedLength = 0;

  const readExact = async (length: number): Promise<Buffer> => {
    if (!Number.isSafeInteger(length) || length < 0) {
      throw new Error("ساختار قطعه‌های داخلی GLB معتبر نیست.");
    }

    while (bufferedLength < length) {
      const { done, value } = await reader.read();
      if (done) throw new Error("فایل GLB ناقص است یا هنگام خواندن پایان یافته است.");
      if (!value?.byteLength) continue;

      bufferedChunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      bufferedLength += value.byteLength;
    }

    const result = Buffer.allocUnsafe(length);
    let copied = 0;
    while (copied < length) {
      const chunk = bufferedChunks[0];
      const bytesToCopy = Math.min(chunk.byteLength, length - copied);
      chunk.copy(result, copied, 0, bytesToCopy);
      copied += bytesToCopy;
      bufferedLength -= bytesToCopy;

      if (bytesToCopy === chunk.byteLength) bufferedChunks.shift();
      else bufferedChunks[0] = chunk.subarray(bytesToCopy);
    }

    return result;
  };

  try {
    if (!Number.isSafeInteger(fileSize) || fileSize < 20) {
      throw new Error("فایل خیلی کوچک است و GLB معتبر به نظر نمی‌رسد.");
    }

    const header = await readExact(12);
    if (header.readUInt32LE(0) !== GLB_MAGIC) {
      throw new Error("فایل انتخاب‌شده GLB نیست؛ فایل با امضای glTF شروع نمی‌شود.");
    }
    if (header.readUInt32LE(4) !== 2) {
      throw new Error("فقط فایل‌های GLB نسخه ۲ پشتیبانی می‌شوند.");
    }

    const declaredLength = header.readUInt32LE(8);
    if (declaredLength !== fileSize) {
      throw new Error("اندازه ثبت‌شده در سربرگ GLB با اندازه واقعی فایل مطابقت ندارد.");
    }

    const jsonChunkHeader = await readExact(8);
    const jsonChunkLength = jsonChunkHeader.readUInt32LE(0);
    const jsonChunkType = jsonChunkHeader.readUInt32LE(4);
    if (
      jsonChunkType !== JSON_CHUNK ||
      jsonChunkLength % 4 !== 0 ||
      20 + jsonChunkLength > declaredLength
    ) {
      throw new Error("قطعه JSON در ابتدای فایل GLB پیدا نشد یا ساختار آن ناقص است.");
    }
    if (jsonChunkLength > MAX_GLB_JSON_CHUNK_BYTES) {
      throw new Error("بخش اطلاعات GLB بیش از حد بزرگ است و امکان اعتبارسنجی امن آن وجود ندارد.");
    }

    let json: Record<string, unknown>;
    try {
      json = JSON.parse((await readExact(jsonChunkLength)).toString("utf8")) as Record<string, unknown>;
    } catch (error) {
      if (error instanceof Error && error.message.includes("GLB")) throw error;
      throw new Error("ساختار JSON داخل فایل GLB معتبر نیست.");
    }

    let binaryLength = 0;
    const nextChunkOffset = 20 + jsonChunkLength;
    if (nextChunkOffset + 8 <= declaredLength) {
      const nextChunkHeader = await readExact(8);
      const nextChunkLength = nextChunkHeader.readUInt32LE(0);
      const nextChunkType = nextChunkHeader.readUInt32LE(4);
      if (
        nextChunkLength % 4 !== 0 ||
        nextChunkOffset + 8 + nextChunkLength > declaredLength
      ) {
        throw new Error("ساختار قطعه‌های داخلی GLB خراب یا ناقص است.");
      }
      if (nextChunkType === JSON_CHUNK) {
        throw new Error("فایل GLB بیش از یک قطعه JSON دارد.");
      }
      if (nextChunkType === BIN_CHUNK) binaryLength = nextChunkLength;
    }

    const asset = json.asset as { version?: string } | undefined;
    if (asset?.version !== "2.0") throw new Error("فایل باید از استاندارد glTF 2.0 استفاده کند.");

    const meshes = Array.isArray(json.meshes)
      ? json.meshes as Array<{ primitives?: Array<{ attributes?: Record<string, unknown> }> }>
      : [];
    const accessors = Array.isArray(json.accessors) ? json.accessors : [];
    const buffers = Array.isArray(json.buffers)
      ? json.buffers as Array<{ byteLength?: number; uri?: string }>
      : [];
    const images = Array.isArray(json.images)
      ? json.images as Array<{ uri?: string }>
      : [];

    const primitives = meshes.flatMap((mesh) =>
      Array.isArray(mesh.primitives) ? mesh.primitives : [],
    );
    if (!meshes.length || !primitives.length) {
      throw new Error("هیچ هندسه سه‌بعدی قابل نمایشی در فایل پیدا نشد.");
    }
    if (!primitives.some((primitive) => Number.isInteger(primitive.attributes?.POSITION))) {
      throw new Error("فایل GLB فاقد داده موقعیت رأس‌ها (POSITION) است.");
    }
    for (const primitive of primitives) {
      const positionAccessor = primitive.attributes?.POSITION;
      if (
        !Number.isInteger(positionAccessor) ||
        Number(positionAccessor) < 0 ||
        Number(positionAccessor) >= accessors.length
      ) {
        throw new Error("یکی از مش‌های فایل GLB به داده هندسی معتبر متصل نیست.");
      }
    }
    if (
      !buffers.length ||
      buffers.some((buffer) => !Number.isInteger(buffer.byteLength) || Number(buffer.byteLength) <= 0)
    ) {
      throw new Error("فایل GLB فاقد بافر هندسی معتبر است.");
    }
    if (buffers.some((buffer) => buffer.uri && !buffer.uri.startsWith("data:"))) {
      throw new Error("این GLB به فایل هندسی خارجی وابسته است. از Tripo خروجی GLB با بافت و فایل‌های Embed شده بگیر.");
    }
    const binaryBuffers = buffers.filter((buffer) => !buffer.uri);
    if (binaryBuffers.length && binaryLength === 0) {
      throw new Error("قطعه باینری هندسه داخل GLB پیدا نشد.");
    }
    const embeddedBufferBytes = binaryBuffers.reduce(
      (sum, buffer) => sum + (Number(buffer.byteLength) || 0),
      0,
    );
    if (embeddedBufferBytes > binaryLength) {
      throw new Error("بخشی از داده‌های هندسی GLB ناقص است.");
    }
    if (images.some((image) => image.uri && !image.uri.startsWith("data:"))) {
      throw new Error("بافت‌های مدل داخل GLB جاسازی نشده‌اند. هنگام خروجی گرفتن در Tripo گزینه GLB همراه با بافت را انتخاب کن.");
    }

    return { meshCount: meshes.length, primitiveCount: primitives.length, hasTexture: images.length > 0 };
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  }

  const body = await req.json().catch(() => null) as {
    productId?: string; imageIndex?: number; modelId?: string; fileId?: string;
    chunkCount?: number; totalBytes?: number;
  } | null;
  const productId = String(body?.productId || "").trim();
  const modelId = String(body?.modelId || "").trim();
  const fileId = String(body?.fileId || "").trim();
  const imageIndex = Number(body?.imageIndex);
  const chunkCount = Number(body?.chunkCount);
  const totalBytes = Number(body?.totalBytes);

  if (!productId || !UUID_PATTERN.test(modelId) || !UUID_PATTERN.test(fileId) ||
      !Number.isInteger(imageIndex) || imageIndex < 0 || !Number.isSafeInteger(totalBytes) ||
      totalBytes < 20 || totalBytes > MAX_GLB_BYTES || !Number.isInteger(chunkCount) ||
      chunkCount !== Math.ceil(totalBytes / CHUNK_BYTES) || chunkCount > MAX_CHUNKS) {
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
  const chunkPath = (index: number) => "risheh/studio/3d-models/" + fileId + "/chunks/" + index + ".part";
  try {
    // Assemble small private chunks into the final private GLB using a streaming reader.
    const existing = await get(blobPathname, { access: "private", useCache: false }).catch(() => null);
    if (!existing || existing.statusCode !== 200 || Number(existing.blob.size) !== totalBytes) {
      if (existing?.statusCode === 200) await del(blobPathname).catch(() => undefined);
      let chunkProblem: string | null = null;
      let currentIndex = 0;
      let currentReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      let written = 0;
      const assembled = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            while (true) {
              if (!currentReader) {
                if (currentIndex >= chunkCount) {
                  if (written !== totalBytes) throw new Error("حجم نهایی قطعه‌ها با حجم فایل مطابقت ندارد.");
                  controller.close();
                  return;
                }
                const part = await get(chunkPath(currentIndex), { access: "private", useCache: false });
                const expected = Math.min(CHUNK_BYTES, totalBytes - currentIndex * CHUNK_BYTES);
                if (!part || part.statusCode !== 200 || !part.stream || Number(part.blob.size) !== expected) {
                  chunkProblem = "قطعه " + (currentIndex + 1) + " ناقص یا موجود نیست.";
                  throw new Error(chunkProblem);
                }
                currentReader = part.stream.getReader();
              }
              const result = await currentReader.read();
              if (result.done) {
                currentReader.releaseLock();
                currentReader = null;
                currentIndex += 1;
                continue;
              }
              if (result.value?.byteLength) {
                written += result.value.byteLength;
                if (written > totalBytes) throw new Error("حجم قطعه‌های دریافتی بیش از مقدار اعلام‌شده است.");
                controller.enqueue(result.value);
                return;
              }
            }
          } catch (error) { controller.error(error); }
        },
        async cancel() {
          if (currentReader) await currentReader.cancel().catch(() => undefined);
        },
      });
      try {
        await put(blobPathname, assembled, {
          access: "private", addRandomSuffix: false, allowOverwrite: true,
          contentType: "model/gltf-binary", multipart: true,
        });
      } catch (putError) {
        // Another request (double click / earlier attempt) may have finished the
        // job and removed the slices meanwhile. Use its result instead of failing.
        const finished = await get(blobPathname, { access: "private", useCache: false }).catch(() => null);
        const finishedOk = Boolean(finished && finished.statusCode === 200 && Number(finished.blob.size) === totalBytes);
        if (!finishedOk) {
          if (chunkProblem) {
            const created = await db.product3DModel.findUnique({ where: { id: modelId }, select: { id: true, version: true, status: true } });
            if (created) {
              return NextResponse.json({ ok: true, id: created.id, version: created.version, status: created.status, message: "این مدل قبلاً وارد ریشه شده است." }, { headers: { "Cache-Control": "no-store" } });
            }
            console.warn("[admin-3d-import] slices missing", { fileId, problem: chunkProblem });
            return NextResponse.json({ ok: false, error: chunkProblem + " فایل ناقص ذخیره شده؛ آن را دوباره انتخاب و بارگذاری کن." }, { status: 409 });
          }
          throw putError;
        }
      }
      const assembledCheck = await get(blobPathname, { access: "private", useCache: false });
      if (!assembledCheck || assembledCheck.statusCode !== 200 || Number(assembledCheck.blob.size) !== totalBytes) {
        await del(blobPathname).catch(() => undefined);
        throw new Error("بررسی اندازه فایل نهایی پس از سرهم‌سازی ناموفق بود.");
      }
    }
    const cleanupChunks = () =>
      Promise.all(Array.from({ length: chunkCount }, (_, index) => del(chunkPath(index)).catch(() => undefined)));
    const blob = await get(blobPathname, { access: "private", useCache: false });
    if (!blob || blob.statusCode !== 200 || !blob.stream) {
      return NextResponse.json({ ok: false, error: "فایل بارگذاری‌شده در فضای خصوصی ریشه پیدا نشد؛ بارگذاری را دوباره انجام بده." }, { status: 404 });
    }
    if (typeof blob.blob.size === "number" && blob.blob.size > MAX_GLB_BYTES) {
      await del(blobPathname).catch(() => undefined);
      return NextResponse.json({ ok: false, error: "حجم فایل ذخیره‌شده از سقف ۲۵۰ مگابایت بیشتر است." }, { status: 413 });
    }
    const byteSize = Number(blob.blob.size);
    console.info("[admin-3d-import] private GLB metadata received", {
      productId,
      modelId,
      fileId,
      byteSize,
    });
    if (!Number.isSafeInteger(byteSize) || byteSize <= 0 || byteSize > MAX_GLB_BYTES) {
      await del(blobPathname).catch(() => undefined);
      return NextResponse.json({ ok: false, error: "حجم فایل باید بیشتر از صفر و حداکثر ۲۵۰ مگابایت باشد." }, { status: 413 });
    }

    let stats: GlbStats;
    try {
      stats = await inspectGlbStream(blob.stream, byteSize);
    } catch (error) {
      console.warn("[admin-3d-import] GLB validation rejected", {
        productId,
        modelId,
        fileId,
        reason: error instanceof Error ? error.message : String(error),
      });
      await del(blobPathname).catch(() => undefined);
      await cleanupChunks();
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
          byteSize,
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
          detail: "Tripo Studio H2.5 • " + created.id + " • " + byteSize + " bytes",
        },
      });
      return created;
    });

    await cleanupChunks();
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

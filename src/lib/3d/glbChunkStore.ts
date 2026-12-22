/**
 * Server-side storage of GLB slices in private Vercel Blob.
 *
 * Never trust `get().blob.size`: the SDK derives it from the Content-Length
 * header and returns 0 when a response has none. Sizes come from `list()` /
 * `head()` (Blob API metadata) or from the bytes actually read.
 */
import { del, get, head, list, put } from "@vercel/blob";
import { glbChunkCount, glbChunkSize } from "./glbUpload";

const PREFETCH = 6;
const READ_ATTEMPTS = 4;

export const glbPath = (fileId: string) => `risheh/studio/3d-models/${fileId}/tripo-model.glb`;
const chunkPrefix = (fileId: string) => `risheh/tmp/glb-chunks/${fileId}/`;
export const chunkPath = (fileId: string, index: number) => `${chunkPrefix(fileId)}${index}.part`;

/** Authoritative object size, or null when the object is not there. */
export async function blobSize(pathname: string): Promise<number | null> {
  try { return (await head(pathname)).size; } catch { return null; }
}

/** Indices of slices that are stored with exactly the expected size. */
export async function storedChunks(fileId: string, totalBytes: number): Promise<number[]> {
  const sizes = new Map<string, number>();
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: chunkPrefix(fileId), cursor, limit: 1000 });
    page.blobs.forEach((b) => sizes.set(b.pathname, b.size));
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return Array.from({ length: glbChunkCount(totalBytes) }, (_, i) => i)
    .filter((i) => sizes.get(chunkPath(fileId, i)) === glbChunkSize(i, totalBytes));
}

async function readChunk(fileId: string, index: number, expected: number): Promise<Uint8Array> {
  let reason = "not found";
  for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt++) {
    try {
      const part = await get(chunkPath(fileId, index), { access: "private", useCache: false });
      if (part?.stream) {
        const bytes = new Uint8Array(await new Response(part.stream).arrayBuffer());
        if (bytes.byteLength === expected) return bytes;
        reason = `read ${bytes.byteLength} of ${expected} bytes`;
      }
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
    if (attempt < READ_ATTEMPTS) await new Promise((r) => setTimeout(r, 300 * attempt));
  }
  throw new Error(`خواندن قطعه ${index + 1} از فضای ذخیره‌سازی ناموفق بود (${reason}). دوباره دکمه بارگذاری را بزن.`);
}

/** Joins the slices (read in parallel, written in order) into the final GLB. */
export async function assembleGlb(fileId: string, totalBytes: number): Promise<void> {
  const count = glbChunkCount(totalBytes);
  const queue: Promise<Uint8Array>[] = [];
  let next = 0;
  const fill = () => {
    while (queue.length < PREFETCH && next < count) {
      const pending = readChunk(fileId, next, glbChunkSize(next, totalBytes));
      pending.catch(() => undefined); // surfaced when awaited in pull()
      queue.push(pending);
      next += 1;
    }
  };
  let readError: unknown = null;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      fill();
      const head = queue.shift();
      if (!head) return controller.close();
      try { controller.enqueue(await head); }
      catch (error) { readError = error; controller.error(error); }
    },
  });
  try {
    await put(glbPath(fileId), stream, {
      access: "private", addRandomSuffix: false, allowOverwrite: true,
      contentType: "model/gltf-binary", multipart: true,
    });
  } catch (error) {
    throw readError ?? error;
  }
  const size = await blobSize(glbPath(fileId));
  if (size !== totalBytes) {
    await del(glbPath(fileId)).catch(() => undefined);
    throw new Error(`اندازه فایل سرهم‌شده (${size}) با فایل اصلی (${totalBytes}) برابر نیست؛ دوباره تلاش کن.`);
  }
}

export async function deleteChunks(fileId: string, count: number): Promise<void> {
  await del(Array.from({ length: count }, (_, i) => chunkPath(fileId, i))).catch((error) => {
    console.warn("[glb-chunks] cleanup failed", { fileId, error: String(error) });
  });
}

/** Removes slices of abandoned uploads older than one day. */
export async function sweepStaleChunks(): Promise<void> {
  try {
    const { blobs } = await list({ prefix: "risheh/tmp/glb-chunks/", limit: 1000 });
    const old = blobs.filter((b) => Date.now() - new Date(b.uploadedAt).getTime() > 86_400_000);
    if (old.length) await del(old.map((b) => b.url));
  } catch (error) {
    console.warn("[glb-chunks] sweep failed", String(error));
  }
}

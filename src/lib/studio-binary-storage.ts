import { del, get, put } from "@vercel/blob";

export type StudioBinaryRecord = {
  id: string;
  contentType: string;
  fileName: string;
  byteSize: number;
  blobPathname: string | null;
  data: Uint8Array | null;
};

export type StudioBinaryUploadKind = "product-images" | "image-studio" | "3d-models";

function safeFileName(value: string): string {
  const cleaned = value.normalize("NFKC").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned.slice(0, 120) || "asset.bin";
}

/**
 * Uploads to the project's private Vercel Blob store.
 * No public URL is exposed to the browser. The database keeps only the
 * private pathname and metadata; bytes stay in object storage.
 */
export async function uploadStudioBinary(
  id: string,
  kind: StudioBinaryUploadKind,
  fileName: string,
  contentType: string,
  bytes: Uint8Array,
): Promise<{ blobPathname: string; url: string; byteSize: number }> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new Error("توکن فضای ذخیره‌سازی خصوصی Vercel Blob در این محیط تنظیم نشده است.");
  }
  if (!bytes.byteLength) throw new Error("فایل خالی است.");
  const pathname = [
    "risheh",
    "studio",
    kind,
    id,
    safeFileName(fileName),
  ].join("/");
  const result = await put(pathname, Buffer.from(bytes), {
    access: "private",
    addRandomSuffix: false,
    contentType,
    multipart: bytes.byteLength >= 5 * 1024 * 1024,
  });
  return { blobPathname: result.pathname, url: result.url, byteSize: bytes.byteLength };
}

export async function getStudioBinaryStream(
  record: Pick<StudioBinaryRecord, "blobPathname" | "data" | "contentType">,
): Promise<ReadableStream<Uint8Array>> {
  if (record.blobPathname) {
    const result = await get(record.blobPathname, { access: "private" });
    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new Error("فایل در فضای ذخیره‌سازی خصوصی ریشه پیدا نشد.");
    }
    return result.stream;
  }
  if (record.data) {
    const bytes = new Uint8Array(record.data);
    return new Blob([bytes], { type: record.contentType }).stream();
  }
  throw new Error("فایل ذخیره‌شده معتبر نیست.");
}

export async function readStudioBinaryBuffer(
  record: Pick<StudioBinaryRecord, "blobPathname" | "data" | "contentType">,
): Promise<Buffer> {
  const stream = await getStudioBinaryStream(record);
  return Buffer.from(await new Response(stream).arrayBuffer());
}

export async function deleteStudioBinaryBlob(
  record: Pick<StudioBinaryRecord, "blobPathname">,
): Promise<void> {
  if (record.blobPathname) await del(record.blobPathname);
}

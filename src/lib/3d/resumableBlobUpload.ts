import { completeMultipartUpload, createMultipartUpload, uploadPart } from "@vercel/blob/client";

/**
 * Resumable, stall-aware direct upload to the private Vercel Blob store.
 *
 * Why this exists: the SDK's built-in `upload()` retries a failed request up to
 * 10 times with exponential back-off and restarts the *whole* request each time.
 * Combined with a monotonic progress bar this looks like a freeze (e.g. at 71%)
 * while the browser silently re-sends the same bytes. Here every part is retried
 * on its own, a watchdog aborts connections that stop moving, and the caller is
 * told exactly what is happening (retrying part N, attempt K, last error).
 */

const MB = 1024 * 1024;
export const PART_SIZE = 8 * MB; // Blob requires >= 5 MB per part (except the last)
const CONCURRENCY = 3;
const MAX_ATTEMPTS = 8;
const STALL_TIMEOUT_MS = 45_000; // no byte sent for this long => abort + retry the part
const BACKOFF_BASE_MS = 1_500;
const BACKOFF_MAX_MS = 12_000;

export type UploadStatus = {
  percentage: number; // 0..100, real bytes confirmed by the store (never inflated)
  uploadedBytes: number;
  totalBytes: number;
  completedParts: number;
  totalParts: number;
  note: string | null; // human readable status (retrying, stalled, ...)
};

export type ResumableUploadOptions = {
  pathname: string;
  file: File;
  handleUploadUrl: string;
  clientPayload: string;
  contentType: string;
  signal?: AbortSignal;
  onStatus: (status: UploadStatus) => void;
};

type PartInfo = { partNumber: number; etag: string };

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
  });

async function requestClientToken(
  handleUploadUrl: string,
  pathname: string,
  clientPayload: string,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetch(handleUploadUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    signal,
    body: JSON.stringify({
      type: "blob.generate-client-token",
      payload: { pathname, clientPayload, multipart: true },
    }),
  });
  const json = await response.json().catch(() => null) as { clientToken?: string; error?: string } | null;
  if (!response.ok || !json?.clientToken) {
    throw new Error(json?.error || "صدور مجوز بارگذاری ناموفق بود (کد " + response.status + ").");
  }
  return json.clientToken;
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

export async function resumableBlobUpload(opts: ResumableUploadOptions): Promise<void> {
  const { file, pathname, handleUploadUrl, clientPayload, contentType, signal, onStatus } = opts;
  const totalBytes = file.size;
  const totalParts = Math.max(1, Math.ceil(totalBytes / PART_SIZE));

  const confirmedBytes = new Map<number, number>(); // partNumber -> bytes confirmed
  const inFlightBytes = new Map<number, number>();   // partNumber -> bytes sent in current attempt
  const completed = new Map<number, PartInfo>();
  let note: string | null = null;
  let lastEmit = 0;

  const emit = (force = false) => {
    const now = Date.now();
    if (!force && now - lastEmit < 150) return;
    lastEmit = now;
    let uploaded = 0;
    confirmedBytes.forEach((v) => { uploaded += v; });
    inFlightBytes.forEach((v) => { uploaded += v; });
    uploaded = Math.min(uploaded, totalBytes);
    onStatus({
      percentage: totalBytes ? Math.min(100, Math.floor((uploaded / totalBytes) * 1000) / 10) : 0,
      uploadedBytes: uploaded,
      totalBytes,
      completedParts: completed.size,
      totalParts,
      note,
    });
  };

  // The client token is valid for one hour; refresh it if a very slow upload gets close.
  let token = await requestClientToken(handleUploadUrl, pathname, clientPayload, signal);
  let tokenIssuedAt = Date.now();
  const getToken = async () => {
    if (Date.now() - tokenIssuedAt > 40 * 60_000) {
      token = await requestClientToken(handleUploadUrl, pathname, clientPayload, signal);
      tokenIssuedAt = Date.now();
    }
    return token;
  };

  note = "در حال آماده‌سازی بارگذاری…";
  emit(true);
  const { key, uploadId } = await createMultipartUpload(pathname, {
    access: "private",
    token,
    contentType,
    abortSignal: signal,
  });

  const failure = new AbortController();

  const sendPart = async (partNumber: number) => {
    const start = (partNumber - 1) * PART_SIZE;
    const body = file.slice(start, Math.min(start + PART_SIZE, totalBytes));
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const attemptController = new AbortController();
      const onOuterAbort = () => attemptController.abort();
      signal?.addEventListener("abort", onOuterAbort, { once: true });
      failure.signal.addEventListener("abort", onOuterAbort, { once: true });

      let stalled = false;
      let lastLoaded = -1;
      let watchdog: ReturnType<typeof setTimeout> | null = null;
      const armWatchdog = () => {
        if (watchdog) clearTimeout(watchdog);
        watchdog = setTimeout(() => { stalled = true; attemptController.abort(); }, STALL_TIMEOUT_MS);
      };

      try {
        armWatchdog();
        inFlightBytes.set(partNumber, 0);
        const result = await uploadPart(pathname, body, {
          access: "private",
          token: await getToken(),
          uploadId,
          key,
          partNumber,
          contentType,
          abortSignal: attemptController.signal,
          onUploadProgress: ({ loaded }) => {
            if (loaded !== lastLoaded) { lastLoaded = loaded; armWatchdog(); }
            inFlightBytes.set(partNumber, Math.min(loaded, body.size));
            emit();
          },
        });
        completed.set(partNumber, { partNumber, etag: result.etag });
        inFlightBytes.delete(partNumber);
        confirmedBytes.set(partNumber, body.size);
        note = null;
        emit(true);
        return;
      } catch (error) {
        inFlightBytes.delete(partNumber);
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        if (failure.signal.aborted) throw new Error("بارگذاری به‌دلیل خطای یک قطعه دیگر متوقف شد.");
        lastError = stalled
          ? new Error("اتصال بیش از " + Math.round(STALL_TIMEOUT_MS / 1000) + " ثانیه بدون انتقال داده ماند.")
          : error;
        if (attempt >= MAX_ATTEMPTS) break;
        const wait = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (attempt - 1));
        note = "قطعه " + partNumber + " از " + totalParts + " دوباره ارسال می‌شود (تلاش " + (attempt + 1) + " از " + MAX_ATTEMPTS + ") — " + describe(lastError);
        emit(true);
        await sleep(wait, signal);
      } finally {
        if (watchdog) clearTimeout(watchdog);
        signal?.removeEventListener("abort", onOuterAbort);
        failure.signal.removeEventListener("abort", onOuterAbort);
      }
    }
    throw new Error(
      "ارسال قطعه " + partNumber + " از " + totalParts + " پس از " + MAX_ATTEMPTS + " تلاش ناموفق بود: " + describe(lastError),
    );
  };

  // Simple worker pool: a failing part cancels the rest quickly.
  const queue = Array.from({ length: totalParts }, (_, i) => i + 1);
  let firstError: unknown = null;
  const workers = Array.from({ length: Math.min(CONCURRENCY, totalParts) }, async () => {
    while (queue.length && !failure.signal.aborted) {
      const partNumber = queue.shift()!;
      try { await sendPart(partNumber); }
      catch (error) {
        if (!firstError) firstError = error;
        failure.abort();
        throw error;
      }
    }
  });
  const results = await Promise.allSettled(workers);
  if (firstError || results.some((r) => r.status === "rejected")) {
    throw (firstError ?? (results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason);
  }

  note = "در حال نهایی‌سازی فایل در فضای ذخیره‌سازی…";
  emit(true);
  const parts = Array.from(completed.values()).sort((a, b) => a.partNumber - b.partNumber);
  await completeMultipartUpload(pathname, parts, {
    access: "private",
    token: await getToken(),
    uploadId,
    key,
    contentType,
    abortSignal: signal,
  });
  note = null;
  emit(true);
}

/**
 * Browser side of the GLB import: parallel, retrying, resumable (also after a
 * page reload, because the server is asked which parts it already has).
 */
import { GLB_CHUNK_BYTES, glbChunkCount, glbChunkSize } from "./glbUpload";

const CONCURRENCY = 4;
const RETRIES = 8;
const IDLE_MS = 45_000;
const RESPONSE_MS = 70_000;
const ENDPOINT = "/api/admin/3d-models/import";

type Session = { key: string; fileId: string; modelId: string };
export type GlbProgress = { stage: "uploading" | "finalizing"; percent: number; sent: number; total: number; note: string | null };

class FatalError extends Error {}
const aborted = () => new DOMException("Upload cancelled", "AbortError");
const storageKey = (key: string) => "risheh:glb:" + key;

function loadSession(key: string): Session {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(key)) || "null") as Session | null;
    if (saved?.key === key) return saved;
  } catch { /* storage unavailable */ }
  const session = { key, fileId: crypto.randomUUID(), modelId: crypto.randomUUID() };
  try { localStorage.setItem(storageKey(key), JSON.stringify(session)); } catch { /* ignore */ }
  return session;
}
const forgetSession = (key: string) => { try { localStorage.removeItem(storageKey(key)); } catch { /* ignore */ } };

const sessionKey = (file: File, productId: string, imageIndex: number) =>
  [productId, imageIndex, file.name, file.size, file.lastModified, GLB_CHUNK_BYTES].join(":");

/** Reject a wrong or truncated file before spending any bandwidth. */
async function checkHeader(file: File) {
  const view = new DataView(await file.slice(0, 12).arrayBuffer());
  if (view.byteLength < 12 || view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) {
    throw new FatalError("این فایل GLB نسخه ۲ معتبر نیست.");
  }
  if (view.getUint32(8, true) !== file.size) throw new FatalError("فایل GLB ناقص است؛ آن را دوباره از Tripo دانلود کن.");
}

function postPart(url: string, body: Blob, signal: AbortSignal, onProgress: (loaded: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer: number | undefined;
    const done = (error?: Error) => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      if (error) reject(error); else resolve();
    };
    const arm = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { done(new Error("ارتباط متوقف شد.")); xhr.abort(); }, ms);
    };
    const onAbort = () => { done(aborted()); xhr.abort(); };
    if (signal.aborted) return reject(aborted());
    signal.addEventListener("abort", onAbort);
    xhr.open("POST", url);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (e) => { arm(IDLE_MS); onProgress(e.loaded); };
    xhr.upload.onload = () => arm(RESPONSE_MS);
    xhr.onerror = () => done(new Error("ارتباط با سرور قطع شد."));
    xhr.onload = () => {
      let result: { ok?: boolean; error?: string } | null = null;
      try { result = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status < 300 && result?.ok) return done();
      const message = result?.error || "پاسخ سرور نامعتبر بود (کد " + xhr.status + ").";
      const fatal = xhr.status >= 400 && xhr.status < 500 && xhr.status !== 408 && xhr.status !== 429;
      done(fatal ? new FatalError(message) : new Error(message));
    };
    arm(IDLE_MS);
    xhr.send(body);
  });
}

/** Backoff delay; while offline, waits for the connection to return. */
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let timer: number | undefined;
    const finish = (error?: Error) => {
      window.clearTimeout(timer);
      window.removeEventListener("online", onOnline);
      signal.removeEventListener("abort", onAbort);
      if (error) reject(error); else resolve();
    };
    const onOnline = () => finish();
    const onAbort = () => finish(aborted());
    if (signal.aborted) return reject(aborted());
    signal.addEventListener("abort", onAbort);
    if (navigator.onLine) timer = window.setTimeout(finish, ms);
    else window.addEventListener("online", onOnline);
  });
}

export async function uploadGlbModel(options: {
  file: File; productId: string; imageIndex: number; signal: AbortSignal;
  onProgress: (progress: GlbProgress) => void;
}): Promise<string> {
  const { file, productId, imageIndex, signal, onProgress } = options;
  await checkHeader(file);
  const session = loadSession(sessionKey(file, productId, imageIndex));
  const total = file.size;
  const count = glbChunkCount(total);
  const partUrl = ENDPOINT + "/chunk?fileId=" + session.fileId;
  let percent = 0;
  let note: string | null = null;
  const stored = new Set<number>();
  const inflight = new Map<number, number>();
  let assembled = false;

  const paint = (stage: GlbProgress["stage"] = "uploading") => {
    let sent = assembled ? total : 0;
    stored.forEach((i) => { sent += glbChunkSize(i, total); });
    inflight.forEach((v) => { sent += v; });
    sent = Math.min(sent, total);
    percent = Math.max(percent, stage === "finalizing" ? 96 : Math.floor((sent / total) * 95));
    onProgress({ stage, percent, sent, total, note });
  };

  const syncWithServer = async () => {
    const response = await fetch(partUrl + "&total=" + total, { cache: "no-store", signal });
    const json = await response.json().catch(() => null);
    if (!response.ok || !json?.ok) throw new Error(json?.error || "بررسی وضعیت بارگذاری ناموفق بود.");
    assembled = json.assembled;
    stored.clear();
    (json.stored as number[]).forEach((i) => stored.add(i));
  };

  const sendMissing = async () => {
    const queue = Array.from({ length: count }, (_, i) => i).filter((i) => !stored.has(i));
    const group = new AbortController();
    const stop = () => group.abort();
    signal.addEventListener("abort", stop);
    let failure: unknown = null;
    const worker = async () => {
      for (let index = queue.shift(); index !== undefined; index = queue.shift()) {
        const size = glbChunkSize(index, total);
        const part = file.slice(index * GLB_CHUNK_BYTES, index * GLB_CHUNK_BYTES + size);
        for (let attempt = 1; ; attempt++) {
          try {
            await postPart(partUrl + "&index=" + index + "&size=" + size, part, group.signal,
              (loaded) => { inflight.set(index!, loaded); paint(); });
            break;
          } catch (error) {
            inflight.delete(index);
            if (group.signal.aborted || error instanceof FatalError || attempt >= RETRIES) throw error;
            note = `تلاش مجدد برای قطعه ${index + 1} از ${count} (${attempt}/${RETRIES})…`;
            paint();
            await pause(Math.min(8000, 700 * 2 ** (attempt - 1)), group.signal);
          }
        }
        inflight.delete(index);
        stored.add(index);
        note = null;
        paint();
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, () =>
        worker().catch((error) => { failure ??= error; stop(); })));
    } finally {
      signal.removeEventListener("abort", stop);
      inflight.clear();
    }
    if (signal.aborted) throw aborted();
    if (failure) throw failure;
  };

  await syncWithServer();
  if (stored.size) note = `ادامه از قبل: ${stored.size} قطعه از ${count} روی سرور موجود است.`;
  paint();

  // Extra rounds only happen if the server reports missing parts at the end.
  for (let round = 1; round <= 3; round++) {
    if (!assembled) await sendMissing();
    if (signal.aborted) throw aborted();
    note = null;
    paint("finalizing");
    const response = await fetch(ENDPOINT, {
      method: "POST", cache: "no-store", signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId, imageIndex, modelId: session.modelId, fileId: session.fileId,
        chunkCount: count, totalBytes: total,
      }),
    });
    const json = await response.json().catch(() => null) as
      { ok?: boolean; error?: string; message?: string; code?: string } | null;
    if (response.ok && json?.ok) {
      forgetSession(session.key);
      onProgress({ stage: "finalizing", percent: 100, sent: total, total, note: null });
      return json.message || "مدل GLB با موفقیت وارد ریشه شد.";
    }
    if (json?.code === "MISSING_CHUNKS") { await syncWithServer(); continue; }
    if (response.status === 422) forgetSession(session.key); // invalid file: server removed it
    throw new Error(json?.error || "ثبت نهایی ناموفق بود (کد " + response.status + "). دوباره دکمه را بزن؛ فایل از نو ارسال نمی‌شود.");
  }
  throw new Error("بعضی قطعه‌ها روی سرور ذخیره نمی‌شوند؛ وضعیت فضای Vercel Blob را بررسی کن.");
}

/** Forget a half-finished upload and free its stored parts. */
export function discardGlbUpload(file: File, productId: string, imageIndex: number) {
  const key = sessionKey(file, productId, imageIndex);
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(key)) || "null") as Session | null;
    if (!saved) return;
    forgetSession(key);
    void fetch(ENDPOINT + "/chunk?fileId=" + saved.fileId + "&count=" + glbChunkCount(file.size), { method: "DELETE" })
      .catch(() => undefined);
  } catch { /* storage unavailable */ }
}

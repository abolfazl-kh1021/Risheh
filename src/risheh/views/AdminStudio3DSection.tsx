"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MSymbol } from "@/components/icons";
import { faDateTime } from "@/lib/fa";
import type { AppData, ArtworkDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";


// Small slices + progress-based timeout: finishes even on very slow upstream
// connections, and a retry resumes with the slices that are already stored.
const GLB_CHUNK_BYTES = 1024 * 1024;
const GLB_CHUNK_CONCURRENCY = 3;
const GLB_CHUNK_RETRIES = 6;
const GLB_IDLE_TIMEOUT_MS = 45_000; // no bytes leaving the browser for this long = stalled
const GLB_RESPONSE_TIMEOUT_MS = 60_000; // waiting for the server after the slice was sent

class ChunkFatalError extends Error {}

function postChunk(url: string, body: Blob, signal: AbortSignal, onProgress: (loaded: number) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer: number | undefined;
    const cleanup = () => { window.clearTimeout(timer); signal.removeEventListener("abort", onAbort); };
    const fail = (error: Error) => { cleanup(); reject(error); };
    const arm = (ms: number, message: string) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { xhr.abort(); fail(new Error(message)); }, ms);
    };
    const onAbort = () => { xhr.abort(); fail(new DOMException("Upload cancelled", "AbortError")); };
    signal.addEventListener("abort", onAbort);
    xhr.open("POST", url);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      arm(GLB_IDLE_TIMEOUT_MS, "ارسال داده متوقف شد (اینترنت بسیار کند یا قطع است).");
      onProgress(event.loaded);
    };
    xhr.upload.onload = () => arm(GLB_RESPONSE_TIMEOUT_MS, "سرور پس از دریافت قطعه پاسخ نداد.");
    xhr.onerror = () => fail(new Error("ارتباط با سرور قطع شد."));
    xhr.onload = () => {
      let result: { ok?: boolean; error?: string } | null = null;
      try { result = JSON.parse(xhr.responseText); } catch { result = null; }
      if (xhr.status >= 200 && xhr.status < 300 && result?.ok) { cleanup(); resolve(); return; }
      const message = result?.error || "پاسخ سرور نامعتبر بود (کد " + xhr.status + ").";
      const retryable = xhr.status >= 500 || xhr.status === 408 || xhr.status === 429 || xhr.status === 0;
      fail(retryable ? new Error(message) : new ChunkFatalError(message));
    };
    arm(GLB_IDLE_TIMEOUT_MS, "ارسال داده شروع نشد (اینترنت بسیار کند یا قطع است).");
    xhr.send(body);
  });
}

type Props = { data: AppData; refresh: () => void; navigate: (to: string) => void };
type ModelRow = {
  id: string;
  productId: string;
  generationMethod: string;
  generationProvider: string | null;
  generationProgress: number;
  generationStage: string | null;
  generationError: string | null;
  generationAttempts: number;
  hasModel: boolean;
  imageIndex: number;
  previewUrl: string | null;
  status: string;
  adminNotes: string | null;
  rejectionReason: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  product: { id: string; title: string; code: string; images: string[]; sellerName: string; sellerPlanId: string };
};

type PendingImport = {
  productId: string;
  imageIndex: number;
  modelId: string;
  fileId: string;
  chunkCount: number;
  totalBytes: number;
};

const STATUS: Record<string, { title: string; className: string }> = {
  PENDING: { title: "در صف تولید", className: "bg-surface-container text-on-surface-variant" },
  PROCESSING: { title: "در حال تولید", className: "bg-tertiary-fixed text-on-tertiary-fixed-variant" },
  READY_FOR_REVIEW: { title: "آماده بازبینی", className: "bg-secondary/15 text-secondary" },
  APPROVED: { title: "تأییدشده", className: "bg-primary-fixed text-on-primary-fixed-variant" },
  PUBLISHED: { title: "منتشرشده", className: "bg-secondary/15 text-secondary" },
  REJECTED: { title: "ردشده", className: "bg-error-container text-on-error-container" },
  FAILED: { title: "ناموفق", className: "bg-error-container text-on-error-container" },
};

export function AdminStudio3DSection({ data, refresh, navigate }: Props) {
  const { toast } = useToast();
  const products = useMemo(
    () => data.artworks.filter((artwork) => artwork.status === "PUBLISHED" && artwork.seller.planId === "gold"),
    [data.artworks],
  );
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ArtworkDTO | null>(null);
  const [imageIndex, setImageIndex] = useState(0);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadStage, setUploadStage] = useState<"idle" | "uploading" | "finalizing">("idle");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNote, setUploadNote] = useState<string | null>(null);
  const [uploadBytes, setUploadBytes] = useState<{ done: number; total: number } | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const uploadCancelledRef = useRef(false);
  const uploadProgressRef = useRef(0);
  const uploadResumeRef = useRef<{ fileKey: string; fileId: string; modelId: string; chunkCount: number; done: Set<number> } | null>(null);
  const [glbFile, setGlbFile] = useState<File | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [tripoPrompt, setTripoPrompt] = useState("Create a highly detailed 3D model of the exact subject in the reference image. Preserve the original artwork, text, inscriptions, symbols, colors, patterns, proportions and all visible details without redesigning them. Add believable thickness and side geometry while keeping the front surface faithful to the image. Use clean, realistic geometry and high-resolution textures. Do not invent extra ornaments, objects, text, logos or background elements. Export as a textured GLB.");
  const glbInputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<ModelRow | null>(null);
  const [reason, setReason] = useState("");

  const image = selected?.images[imageIndex] ?? selected?.images[0] ?? "";
  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return products
      .filter((product) => !q ||
        product.title.toLocaleLowerCase().includes(q) ||
        product.code.toLocaleLowerCase().includes(q) ||
        product.seller.name.toLocaleLowerCase().includes(q) ||
        (product.seller.shopTitle ?? "").toLocaleLowerCase().includes(q))
      .slice(0, 80);
  }, [products, query]);

  const reload = useCallback(async (productId?: string) => {
    try {
      const response = await fetch(
        "/api/admin/3d-models" + (productId ? "?productId=" + encodeURIComponent(productId) : ""),
        { cache: "no-store" },
      );
      const json = await response.json();
      if (response.ok && json.ok) {
        setModels(json.models as ModelRow[]);
      }
    } catch (error) {
      console.error("[admin-3d] refresh failed", error);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (!selected) return;
    setImageIndex(0);
    setGlbFile(null);
    setPendingImport(null);
    if (glbInputRef.current) glbInputRef.current.value = "";
    void reload(selected.id);
  }, [selected, reload]);

  const rows = models.filter((model) => model.productId === selected?.id);
  const pendingImportForSelection = pendingImport && pendingImport.productId === selected?.id && pendingImport.imageIndex === imageIndex
    ? pendingImport
    : null;
  const hasActiveJob = rows.some((model) => model.status === "PENDING" || model.status === "PROCESSING");

  useEffect(() => {
    if (!hasActiveJob || !selected) return;
    const timer = window.setInterval(() => { void reload(selected.id); }, 5000);
    return () => window.clearInterval(timer);
  }, [hasActiveJob, selected, reload]);

  const discardUploadResume = () => {
    const old = uploadResumeRef.current;
    uploadResumeRef.current = null;
    if (old) {
      void fetch("/api/admin/3d-models/import/chunk?fileId=" + encodeURIComponent(old.fileId) + "&count=" + old.chunkCount, {
        method: "DELETE", cache: "no-store",
      }).catch(() => undefined);
    }
  };

  const importGlb = async () => {
    if (!selected || !image || uploading) return;

    const retrySession = pendingImport &&
      pendingImport.productId === selected.id &&
      pendingImport.imageIndex === imageIndex
      ? pendingImport
      : null;

    if (!retrySession && !glbFile) return;
    if (!retrySession && glbFile && !glbFile.name.toLowerCase().endsWith(".glb")) {
      toast({ title: "فرمت فایل معتبر نیست", description: "فقط فایل GLB خروجی Tripo را انتخاب کن.", variant: "destructive" });
      return;
    }
    if (!retrySession && glbFile && glbFile.size > 250 * 1024 * 1024) {
      toast({ title: "حجم فایل زیاد است", description: "حداکثر حجم مجاز GLB برابر ۲۵۰ مگابایت است.", variant: "destructive" });
      return;
    }

    setUploading(true);
    setUploadError(null);
    uploadProgressRef.current = retrySession ? 95 : 0;
    setUploadProgress(uploadProgressRef.current);
    let session: PendingImport | null = retrySession;
    let blobUploaded = Boolean(retrySession);

    try {
      if (!session) {
        if (!glbFile) throw new Error("فایل GLB انتخاب نشده است.");
        const chunkCount = Math.ceil(glbFile.size / GLB_CHUNK_BYTES);
        const fileKey = glbFile.name + ":" + glbFile.size + ":" + glbFile.lastModified;
        let upload = uploadResumeRef.current;
        if (!upload || upload.fileKey !== fileKey) {
          discardUploadResume();
          upload = { fileKey, fileId: crypto.randomUUID(), modelId: crypto.randomUUID(), chunkCount, done: new Set<number>() };
          uploadResumeRef.current = upload;
        }
        const resume = upload;
        session = {
          productId: selected.id,
          imageIndex,
          modelId: resume.modelId,
          fileId: resume.fileId,
          chunkCount,
          totalBytes: glbFile.size,
        };
        const fileSize = glbFile.size;
        const sizeOf = (index: number) => Math.min(GLB_CHUNK_BYTES, fileSize - index * GLB_CHUNK_BYTES);
        setUploadStage("uploading");
        uploadCancelledRef.current = false;
        const controller = new AbortController();
        uploadAbortRef.current = controller;
        const inflight = new Map<number, number>();
        const paint = () => {
          let sent = 0;
          resume.done.forEach((i) => { sent += sizeOf(i); });
          inflight.forEach((v) => { sent += v; });
          uploadProgressRef.current = Math.max(uploadProgressRef.current, Math.min(90, Math.floor((sent / fileSize) * 90)));
          setUploadProgress(uploadProgressRef.current);
          setUploadBytes({ done: sent, total: fileSize });
        };
        if (resume.done.size > 0) {
          uploadProgressRef.current = 0;
          setUploadNote("ادامه از قطعه‌های ذخیره‌شده قبلی (" + resume.done.size + " از " + chunkCount + ")");
        }
        paint();
        let nextIndex = 0;
        const uploadOne = async (index: number) => {
          if (resume.done.has(index)) return;
          const offset = index * GLB_CHUNK_BYTES;
          const part = glbFile.slice(offset, offset + sizeOf(index));
          let lastError: unknown = null;
          for (let attempt = 1; attempt <= GLB_CHUNK_RETRIES; attempt++) {
            if (controller.signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
            try {
              await postChunk(
                "/api/admin/3d-models/import/chunk?fileId=" + encodeURIComponent(resume.fileId) + "&index=" + index + "&count=" + chunkCount,
                part,
                controller.signal,
                (loaded) => { inflight.set(index, loaded); paint(); },
              );
              inflight.delete(index);
              resume.done.add(index);
              paint();
              setUploadNote(null);
              return;
            } catch (error) {
              inflight.delete(index);
              if (controller.signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
              if (error instanceof ChunkFatalError) throw error;
              lastError = error;
              if (attempt === GLB_CHUNK_RETRIES) break;
              setUploadNote("تلاش مجدد برای قطعه " + (index + 1) + " از " + chunkCount + " (" + attempt + "/" + GLB_CHUNK_RETRIES + ")…");
              await new Promise((r) => window.setTimeout(r, Math.min(6000, 700 * 2 ** (attempt - 1))));
            }
          }
          throw lastError instanceof Error ? lastError : new Error("ارسال یکی از قطعه‌های فایل ناموفق بود.");
        };
        const worker = async () => {
          for (;;) {
            if (controller.signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
            const index = nextIndex++;
            if (index >= chunkCount) return;
            await uploadOne(index);
          }
        };
        try {
          await Promise.all(Array.from({ length: Math.min(GLB_CHUNK_CONCURRENCY, chunkCount) }, () => worker()));
        } catch (error) {
          controller.abort();
          // Stored slices are kept: pressing the upload button again resumes from them.
          throw error;
        } finally {
          uploadAbortRef.current = null;
        }
        uploadResumeRef.current = null; // everything is stored; finalization has its own retry

        blobUploaded = true;
        setPendingImport(session);
        uploadProgressRef.current = 92;
        setUploadProgress(uploadProgressRef.current);
      }

      setUploadStage("finalizing");
      uploadProgressRef.current = Math.max(uploadProgressRef.current, 95);
      setUploadProgress(uploadProgressRef.current);

      const response = await fetch("/api/admin/3d-models/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...session,
          chunkCount: session.chunkCount,
          totalBytes: session.totalBytes,
        }),
        cache: "no-store",
      });
      const json = await response.json().catch(() => null) as { ok?: boolean; error?: string; message?: string } | null;
      if (!response.ok || !json?.ok) {
        const message = json?.error || (
          response.status >= 500
            ? "فایل منتقل شده، اما سرور هنگام ثبت نهایی پاسخ کامل نداد. تلاش مجدد بدون بارگذاری دوباره امکان‌پذیر است."
            : "ثبت فایل انجام نشد. جزئیات پاسخ سرور در دسترس نیست."
        );
        setUploadError(message);

        // A 5xx means the Blob may still be valid and can be finalized again.
        // Validation/permission/not-found responses are not retryable with the
        // same stored object, so let the admin pick the file again.
        if (response.status < 500) {
          setPendingImport(null);
          blobUploaded = false;
        }

        toast({
          title: response.status >= 500 ? "فایل منتقل شد؛ ثبت نهایی ناموفق بود" : "ذخیره‌سازی مدل انجام نشد",
          description: message,
          variant: "destructive",
        });
        return;
      }

      uploadProgressRef.current = 100;
      setUploadProgress(100);
      setUploadError(null);
      toast({ title: "مدل وارد شد", description: json.message || "مدل GLB با موفقیت وارد ریشه شد." });
      setPendingImport(null);
      setGlbFile(null);
      if (glbInputRef.current) glbInputRef.current.value = "";
      await reload(selected.id);
      refresh();
    } catch (error) {
      const message = error instanceof DOMException && error.name === "AbortError"
        ? "بارگذاری توسط شما لغو شد."
        : error instanceof Error ? error.message : "اتصال به فضای ذخیره‌سازی خصوصی برقرار نشد.";
      setUploadError(message);
      toast({
        title: blobUploaded ? "فایل منتقل شد؛ ثبت نهایی را دوباره امتحان کن" : "انتقال فایل کامل نشد",
        description: message,
        variant: "destructive",
      });
    } finally {
      uploadAbortRef.current = null;
      setUploadNote(null);
      setUploading(false);
      setUploadStage("idle");
    }
  };

  const copyTripoPrompt = async () => {
    try {
      await navigator.clipboard.writeText(tripoPrompt);
      toast({ title: "متن آماده کپی شد", description: "متن را در بخش توضیحات Tripo وارد کن، در صورت پشتیبانی." });
    } catch {
      toast({ title: "کپی خودکار ممکن نشد", description: "متن را از کادر انتخاب و دستی کپی کن.", variant: "destructive" });
    }
  };

  const act = async (model: ModelRow, action: string, rejectionReason?: string) => {
    try {
      const response = await fetch("/api/admin/3d-models/" + model.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, rejectionReason }),
      });
      const json = await response.json();
      if (!response.ok || !json.ok) {
        toast({ title: "عملیات ناموفق", description: json.error || "خطای نامشخص", variant: "destructive" });
        return false;
      }
      toast({ title: "مدیریت مدل سه‌بعدی", description: json.message });
      if (selected) await reload(selected.id);
      refresh();
      return true;
    } catch {
      toast({ title: "خطای ارتباط", description: "ارتباط با سرور برقرار نشد.", variant: "destructive" });
      return false;
    }
  };

  const remove = async (model: ModelRow) => {
    const response = await fetch("/api/admin/3d-models/" + model.id, { method: "DELETE" });
    const json = await response.json();
    if (response.ok && json.ok) {
      toast({ title: "نسخه حذف شد", description: json.message });
      if (selected) await reload(selected.id);
    } else {
      toast({ title: "حذف ناموفق", description: json.error, variant: "destructive" });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-2xl border border-secondary/20 bg-secondary/5 p-4">
        <div className="flex items-start gap-3">
          <MSymbol name="view_in_ar" size={25} className="text-secondary" />
          <div className="min-w-0">
            <h2 className="font-headline-sm font-bold text-primary">استودیوی هوشمند مدل سه‌بعدی</h2>
            <p className="mt-1 text-xs leading-6 text-on-surface-variant">
              تولید مدل را در حساب رایگان Tripo Studio انجام بده، فایل GLB را اینجا بارگذاری کن؛ ریشه آن را اعتبارسنجی و در فضای خصوصی ذخیره می‌کند و سپس پیش‌نمایش، HTML مستقل و روند تأیید/رد را در اختیار تو می‌گذارد.
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-2xl bg-surface-container-lowest p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-bold text-primary">
            <MSymbol name="inventory_2" className="text-secondary" />۱) انتخاب محصول طلایی
          </h3>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="جستجوی نام، کد یا فروشنده…"
            className="w-full max-w-xs rounded-xl border border-outline-variant/60 bg-surface-container-low px-3 py-2 text-xs text-primary outline-none focus:border-secondary"
          />
        </div>
        {filtered.length === 0 ? (
          <p className="py-8 text-center text-xs text-outline">محصول منتشرشده‌ای از فروشندگان طلایی پیدا نشد.</p>
        ) : (
          <div className="grid max-h-80 grid-cols-1 gap-2 overflow-y-auto md:grid-cols-2 xl:grid-cols-3">
            {filtered.map((product) => (
              <button
                key={product.id}
                onClick={() => setSelected(product)}
                className={cn(
                  "flex items-center gap-3 rounded-xl border p-2.5 text-right transition",
                  selected?.id === product.id ? "border-secondary bg-secondary/10" : "border-outline-variant/50 hover:border-secondary/60",
                )}
              >
                <img src={product.images[0] ?? ""} alt="" className="h-12 w-12 rounded-lg object-cover" />
                <span className="min-w-0 flex-1">
                  <b className="block truncate text-xs text-primary">{product.title}</b>
                  <small className="block truncate text-[10px] text-outline">{product.code} • {product.seller.shopTitle ?? product.seller.name}</small>
                </span>
                <span className="rounded-full bg-tertiary-fixed px-2 py-1 text-[9px] font-black text-on-tertiary-fixed-variant">طلایی</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {selected && (
        <>
          <section className="grid grid-cols-1 gap-4 rounded-2xl bg-surface-container-lowest p-4 shadow-sm lg:grid-cols-[minmax(0,1fr)_280px]">
            <div>
              <h3 className="mb-3 flex items-center gap-2 font-bold text-primary">
                <MSymbol name="image" className="text-secondary" />۲) انتخاب تصویر مرجع برای Tripo
              </h3>
              <p className="mb-3 text-xs leading-6 text-on-surface-variant">
                واضح‌ترین تصویر محصول را انتخاب کن؛ بهتر است تمام سوژه داخل کادر باشد و نوشته‌ها، تزئینات و لبه‌ها واضح دیده شوند.
              </p>
              <div className="mb-3 flex flex-wrap gap-2">
                {selected.images.map((src, index) => (
                  <button
                    key={src + index}
                    onClick={() => setImageIndex(index)}
                    className={cn("overflow-hidden rounded-lg border-2", imageIndex === index ? "border-secondary" : "border-transparent")}
                  >
                    <img src={src} alt={"تصویر " + (index + 1)} className="h-20 w-20 object-cover" />
                  </button>
                ))}
              </div>
              <a
                href={"/api/admin/3d-models/reference-image?productId=" + encodeURIComponent(selected.id) + "&imageIndex=" + imageIndex}
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-3 text-xs font-bold text-on-primary hover:bg-primary-container"
              >
                <MSymbol name="download" size={17} /> دانلود همین تصویر برای Tripo
              </a>
              <p className="mt-3 text-[10px] leading-5 text-outline">
                همین فایل دانلودشده را در Tripo به‌عنوان تصویر مرجع بارگذاری کن. بعد از ساخت مدل، خروجی GLB را از Tripo دانلود و در مرحله بعد همین‌جا وارد کن.
              </p>
            </div>
            <div className="rounded-2xl bg-surface-container-low p-3">
              <p className="mb-2 text-xs font-bold text-primary">تصویر انتخاب‌شده</p>
              <img src={image} alt={selected.title} className="aspect-square w-full rounded-xl bg-white object-contain" />
              <p className="mt-2 text-[10px] text-on-surface-variant">{selected.title}</p>
              <p className="text-[10px] text-outline">{selected.code} • {selected.seller.shopTitle ?? selected.seller.name}</p>
              <a href={"/api/admin/3d-models/reference-image?productId=" + encodeURIComponent(selected.id) + "&imageIndex=" + imageIndex} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-outline-variant px-3 py-2 text-[10px] font-bold text-primary">
                <MSymbol name="download" size={15} /> دریافت تصویر انتخاب‌شده
              </a>
            </div>
          </section>

          <section className="rounded-2xl bg-surface-container-lowest p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 font-bold text-primary"><MSymbol name="deployed_code" className="text-secondary" />۳) ساخت مدل در Tripo Studio</h3>
                <p className="mt-1 text-[11px] leading-5 text-on-surface-variant">ساخت مدل بیرون از ریشه انجام می‌شود؛ برای این مسیر هیچ API Key یا پرداختی به ریشه لازم نیست.</p>
              </div>
              <a href="https://studio.tripo3d.ai/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-on-primary hover:bg-primary-container">
                <MSymbol name="open_in_new" size={16} /> باز کردن Tripo Studio
              </a>
            </div>
            <ol className="mt-3 grid grid-cols-1 gap-2 text-[11px] leading-6 text-on-surface-variant md:grid-cols-2">
              <li className="rounded-lg bg-surface-container-low p-2.5">۱. در Tripo وارد Image to 3D شو و تصویر دانلودشده از ریشه را بارگذاری کن.</li>
              <li className="rounded-lg bg-surface-container-low p-2.5">۲. در پلن رایگان مدل H2.5 را انتخاب کن؛ خروجی قابل دانلود رایگان به این مدل محدود است.</li>
              <li className="rounded-lg bg-surface-container-low p-2.5">۳. در صورت امکان، بافت را فعال نگه دار و صبر کن تا مدل ساخته شود.</li>
              <li className="rounded-lg bg-surface-container-low p-2.5">۴. از منوی دانلود، فرمت GLB همراه با بافت را بگیر؛ فایل ZIP یا فایل‌های جداگانه را اینجا بارگذاری نکن.</li>
            </ol>
            <div className="mt-3 rounded-xl border border-secondary/20 bg-secondary/5 p-3 text-[10px] leading-6 text-on-surface-variant">
              **محدودیت پلن رایگان Tripo:** طبق جدول فعلی، ۲۰۰ اعتبار ماهانه دارد؛ تولید پایه H2.5 حدود ۱۵ اعتبار مصرف می‌کند و فقط H2.5 اجازه خروجی سه‌بعدی در پلن Free را دارد. خروجی رایگان ممکن است عمومی باشد؛ فقط تصاویر و آثاری را به Tripo بده که مالک آن هستی یا مجوز ارسالشان را داری. برای استفاده تجاری، شرایط مجوز Tripo را جداگانه بررسی کن.
            </div>
            <div className="mt-4">
              <div className="mb-1 flex items-center justify-between gap-2">
                <label htmlFor="tripo-prompt" className="text-xs font-bold text-primary">متن پیشنهادی برای حفظ جزئیات اثر</label>
                <button type="button" onClick={() => void copyTripoPrompt()} className="rounded-lg border border-outline-variant px-3 py-1.5 text-[10px] font-bold text-secondary">کپی متن</button>
              </div>
              <textarea id="tripo-prompt" value={tripoPrompt} onChange={(event) => setTripoPrompt(event.target.value)} rows={4} className="w-full rounded-xl border border-outline-variant/60 bg-surface-container-low p-3 text-left text-[11px] leading-5 text-primary outline-none focus:border-secondary" dir="ltr" />
              <p className="mt-1 text-[10px] text-outline">در صورت نمایش فیلد Prompt در Tripo، این متن را وارد کن؛ در غیر این صورت فقط تصویر مرجع را بده.</p>
            </div>
          </section>

          <section className="rounded-2xl bg-surface-container-lowest p-4 shadow-sm">
            <h3 className="flex items-center gap-2 font-bold text-primary"><MSymbol name="upload_file" className="text-secondary" />۴) واردکردن مدل GLB به ریشه</h3>
            <p className="mt-1 text-[11px] leading-6 text-on-surface-variant">پس از دانلود مدل از Tripo، فایل نهایی با پسوند GLB را اینجا انتخاب کن. ریشه ساختار فایل، مش‌ها و وابستگی بافت‌ها را بررسی می‌کند و فایل را در فضای خصوصی ذخیره خواهد کرد.</p>
            <div className="mt-3 rounded-xl border border-dashed border-outline-variant bg-surface-container-low p-3">
              <input
                ref={glbInputRef}
                type="file"
                accept=".glb,model/gltf-binary,application/octet-stream"
                onChange={(event) => {
                  setGlbFile(event.target.files?.[0] ?? null);
                  setPendingImport(null);
                  setUploadError(null);
                  uploadProgressRef.current = 0;
                  setUploadProgress(0);
                }}
                className="block w-full text-xs text-primary file:ml-3 file:rounded-lg file:border-0 file:bg-primary file:px-3 file:py-2 file:text-[10px] file:font-bold file:text-on-primary"
              />
              {glbFile && <p className="mt-2 text-[10px] text-secondary" dir="ltr">{glbFile.name} • {(glbFile.size / (1024 * 1024)).toFixed(2)} MB</p>}
              <p className="mt-2 text-[10px] leading-5 text-outline">حداکثر حجم ۲۵۰ مگابایت است. فایل GLB باید هندسه و بافت‌ها را داخل خودش داشته باشد؛ فایل‌های وابسته خارجی پذیرفته نمی‌شوند. فایل بخش‌بخش (هر بخش ۱ مگابایت) و با ادامه‌ی خودکار پس از قطع شدن اینترنت ارسال می‌شود.</p>
              {(uploading || uploadProgress > 0 || uploadError) && (
                <div className="mt-3 rounded-lg bg-surface-container p-3">
                  <div className="mb-1 flex justify-between gap-3 text-[10px] text-on-surface-variant">
                    <span>
                      {uploading
                        ? uploadStage === "uploading"
                          ? "در حال انتقال فایل به فضای خصوصی…"
                          : "انتقال کامل شد؛ در حال بررسی و ثبت نهایی…"
                        : uploadProgress === 100
                          ? "فایل با موفقیت در ریشه ذخیره شد."
                          : uploadError
                            ? "فرایند ذخیره‌سازی متوقف شد."
                            : "آماده ادامه ذخیره‌سازی"}
                    </span>
                    <span>{uploadProgress}٪</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-surface-container-high">
                    <div
                      className={cn("h-full rounded-full bg-secondary transition-[width] duration-300", uploading && uploadStage === "finalizing" && "animate-pulse")}
                      style={{ width: uploadProgress + "%" }}
                    />
                  </div>
                  {uploading && uploadStage === "uploading" && uploadBytes && (
                    <p className="mt-2 text-[10px] leading-5 text-on-surface-variant" dir="ltr">
                      {(uploadBytes.done / (1024 * 1024)).toFixed(1)} / {(uploadBytes.total / (1024 * 1024)).toFixed(1)} MB
                    </p>
                  )}
                  {uploading && uploadNote && <p role="status" className="mt-2 rounded-lg bg-secondary/10 p-2 text-[10px] leading-5 text-on-surface-variant">{uploadNote}</p>}
                  {uploading && uploadStage === "finalizing" && <p className="mt-2 text-[10px] leading-5 text-on-surface-variant">برای جلوگیری از دانلود دوباره فایل‌های حجیم، سرور فقط سربرگ و بخش اطلاعات GLB را از فضای خصوصی می‌خواند و سپس مدل را ثبت می‌کند. درصد ۱۰۰ پس از ثبت موفق نمایش داده می‌شود.</p>}
                  {uploadError && <p role="alert" className="mt-2 rounded-lg bg-error-container/70 p-2 text-[10px] leading-5 text-on-error-container">{uploadError}</p>}
                </div>
              )}
              {pendingImportForSelection && !uploading && (
                <p className="mt-3 rounded-lg border border-secondary/20 bg-secondary/5 p-3 text-[10px] leading-5 text-on-surface-variant">
                  فایل قبلاً به فضای خصوصی منتقل شده است؛ فقط ثبت نهایی باقی مانده. با زدن دکمه زیر دوباره بارگذاری نمی‌شود.
                </p>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void importGlb()}
                disabled={(!glbFile && !pendingImportForSelection) || uploading || !image || hasActiveJob}
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-3 text-xs font-bold text-on-primary hover:bg-primary-container disabled:opacity-50"
              >
                <MSymbol name="cloud_upload" size={17} />
                {uploading ? (uploadStage === "uploading" ? "در حال بارگذاری فایل…" : "در حال اعتبارسنجی و ثبت نهایی…") : hasActiveJob ? "یک عملیات دیگر برای این محصول در جریان است" : pendingImportForSelection ? "تلاش مجدد ثبت نهایی (بدون بارگذاری دوباره)" : "بارگذاری GLB و ارسال برای بازبینی"}
              </button>
              {uploading && uploadStage === "uploading" && <button type="button" onClick={() => { uploadCancelledRef.current = true; uploadAbortRef.current?.abort(); }} className="rounded-xl border border-error px-3 py-2.5 text-[10px] text-error">لغو بارگذاری</button>}
              {(glbFile || pendingImportForSelection) && <button type="button" onClick={() => { discardUploadResume(); setGlbFile(null); setPendingImport(null); setUploadError(null); uploadProgressRef.current = 0; setUploadProgress(0); if (glbInputRef.current) glbInputRef.current.value = ""; }} className="rounded-xl border border-outline-variant px-3 py-2.5 text-[10px] text-outline">لغو فایل انتخاب‌شده</button>}
            </div>
          </section>

          <section className="rounded-2xl bg-surface-container-lowest p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="flex items-center gap-2 font-bold text-primary"><MSymbol name="history" className="text-secondary" />۵) نسخه‌ها و انتشار</h3>
              <button onClick={() => void reload(selected.id)} className="text-[11px] text-secondary">بروزرسانی</button>
            </div>
            {rows.length === 0 ? (
              <p className="py-8 text-center text-xs text-outline">برای این محصول هنوز مدل هوش مصنوعی تولید نشده است.</p>
            ) : (
              <div className="flex flex-col gap-3">
                {rows.map((model) => {
                  const status = STATUS[model.status] ?? { title: model.status, className: "bg-surface-container text-outline" };
                  const imageSrc = model.previewUrl || model.product.images[model.imageIndex] || model.product.images[0] || "";
                  const progress = Math.max(0, Math.min(100, model.generationProgress || 0));
                  return (
                    <article key={model.id} className="rounded-xl border border-outline-variant/40 bg-surface-container-low p-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <img src={imageSrc} alt="" className="h-14 w-14 rounded-lg bg-white object-cover" />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-primary">مدل سه‌بعدی • نسخه {model.version}</p>
                          <p className="mt-1 text-[10px] text-secondary">{model.generationProvider || "منبع ثبت نشده"}</p>
                          <p className="mt-1 text-[10px] text-outline">{faDateTime(model.createdAt)}</p>
                          <p className="mt-1 text-[10px] text-on-surface-variant">{model.generationStage || "—"}</p>
                        </div>
                        <span className={cn("rounded-full px-2.5 py-1 text-[10px] font-bold", status.className)}>{status.title}</span>
                      </div>
                      {(model.status === "PENDING" || model.status === "PROCESSING") && (
                        <div className="mt-3">
                          <div className="mb-1 flex justify-between text-[10px] text-on-surface-variant">
                            <span>{model.status === "PENDING" ? "در انتظار شروع درخواست" : "پیشرفت پردازش"}</span>
                            <span>{progress}٪</span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-surface-container">
                            <div className="h-full rounded-full bg-secondary transition-all" style={{ width: progress + "%" }} />
                          </div>
                        </div>
                      )}
                      {model.generationError && (
                        <p className="mt-2 rounded-lg bg-error-container/70 p-2 text-[10px] leading-5 text-on-error-container">{model.generationError}</p>
                      )}
                      {model.rejectionReason && (
                        <p className="mt-2 rounded-lg bg-error-container/70 p-2 text-[10px] leading-5 text-on-error-container">{model.rejectionReason}</p>
                      )}
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        <button onClick={() => navigate("product/" + model.productId)} className="rounded-lg border border-secondary/40 bg-secondary/5 px-2.5 py-2 text-[10px] font-bold text-secondary">جزئیات محصول</button>
                        {model.hasModel && (
                          <>
                            <button onClick={() => setPreview(model.id)} className="rounded-lg bg-surface-container px-2.5 py-2 text-[10px] font-bold text-primary">پیش‌نمایش ۳۶۰ درجه</button>
                            <a href={"/api/admin/3d-models/" + model.id + "/html"} target="_blank" rel="noreferrer" className="rounded-lg bg-surface-container px-2.5 py-2 text-[10px] font-bold text-primary">بازکردن HTML</a>
                            <a href={"/api/admin/3d-models/" + model.id + "/html?download=1"} className="rounded-lg bg-surface-container px-2.5 py-2 text-[10px] font-bold text-primary">دانلود HTML مستقل</a>
                          </>
                        )}
                        {model.status === "READY_FOR_REVIEW" && (
                          <>
                            <button onClick={() => void act(model, "approve")} className="rounded-lg bg-primary px-3 py-2 text-[10px] font-bold text-on-primary">تأیید مدل</button>
                            <button onClick={() => { setRejecting(model); setReason(""); }} className="rounded-lg border border-error/30 px-3 py-2 text-[10px] font-bold text-error">رد مدل</button>
                          </>
                        )}
                        {model.status === "APPROVED" && (
                          <button onClick={() => void act(model, "publish")} className="rounded-lg bg-secondary px-3 py-2 text-[10px] font-bold text-white">انتشار در فروشگاه</button>
                        )}
                        {model.status === "PUBLISHED" && (
                          <button onClick={() => void act(model, "unpublish")} className="rounded-lg bg-surface-container px-3 py-2 text-[10px] font-bold text-primary">توقف انتشار</button>
                        )}
                        {["FAILED", "REJECTED"].includes(model.status) && (
                          <button onClick={() => void remove(model)} className="rounded-lg bg-error-container px-3 py-2 text-[10px] font-bold text-on-error-container">حذف نسخه</button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {rejecting && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-surface-container-lowest p-4 shadow-xl">
            <h3 className="font-bold text-primary">رد مدل سه‌بعدی</h3>
            <p className="mt-1 text-xs text-on-surface-variant">علت رد را ثبت کنید تا در سابقهٔ نسخه نگهداری شود.</p>
            <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} className="mt-3 w-full rounded-xl border border-outline-variant p-3 text-xs text-primary" />
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={() => setRejecting(null)} className="rounded-xl px-4 py-2 text-xs text-outline">انصراف</button>
              <button
                disabled={!reason.trim()}
                onClick={async () => { if (await act(rejecting, "reject", reason.trim())) setRejecting(null); }}
                className="rounded-xl bg-error px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >ثبت رد</button>
            </div>
          </div>
        </div>
      )}

      {preview && (
        <div className="fixed inset-0 z-[80] flex flex-col bg-black/70 p-3 md:p-6" role="dialog" aria-label="پیش‌نمایش مدل سه‌بعدی">
          <div className="mx-auto flex w-full max-w-5xl items-center justify-between pb-2 text-white">
            <b className="text-sm">پیش‌نمایش مدل واقعی تولیدشده از تصویر</b>
            <button onClick={() => setPreview(null)} className="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-bold hover:bg-white/25">بستن</button>
          </div>
          <iframe
            key={preview}
            title="پیش‌نمایش نمای ۳۶۰ درجه"
            src={"/api/admin/3d-models/" + preview + "/html"}
            className="mx-auto w-full max-w-5xl flex-1 rounded-2xl border-0 bg-white"
          />
        </div>
      )}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MSymbol } from "@/components/icons";
import { getProduct3DTemplate } from "@/lib/3d/templates";
import { cn } from "@/lib/utils";

declare module "react" {
  // React type augmentation is a required TypeScript pattern for custom elements.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      "model-viewer": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string;
        alt?: string;
        "camera-controls"?: boolean | string;
        "auto-rotate"?: boolean | string;
        "auto-rotate-delay"?: string | number;
        "rotation-per-second"?: string;
        "shadow-intensity"?: string;
        "shadow-softness"?: string;
        exposure?: string;
        "camera-orbit"?: string;
        "field-of-view"?: string;
        "camera-target"?: string;
        "interaction-prompt"?: string;
        loading?: string;
        reveal?: string;
        "touch-action"?: string;
      };
    }
  }
}

export type Product3DImageParams = {
  fit: "contain" | "cover";
  zoom: number;
  offsetX: number;
  offsetY: number;
  backgroundColor: string;
};

type ViewerModel = HTMLElement & {
  loaded?: boolean;
  getDimensions?: () => { x: number; y: number; z: number };
  createTexture: (uri: string, mimeType?: string) => Promise<unknown>;
  model?: {
    materials?: Array<{
      name?: string;
      pbrMetallicRoughness?: {
        baseColorTexture?: {
          setTexture: (texture: unknown) => void;
        };
      };
    }>;
  };
};

type ViewerErrorEvent = Event & {
  detail?: {
    type?: string;
    sourceEvent?: Event & { message?: string };
  };
};

type ViewerProgressEvent = Event & {
  detail?: { totalProgress?: number };
};

const VIEWER_SOURCES = [
  "/api/3d-viewer/runtime",
  "https://ajax.googleapis.com/ajax/libs/model-viewer/4.0.0/model-viewer.min.js",
  "https://cdn.jsdelivr.net/npm/@google/model-viewer@4.0.0/dist/model-viewer.min.js",
];

let viewerPromise: Promise<void> | null = null;

function loadViewerSource(source: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.type = "module";
    script.src = source;
    script.async = true;

    const timeout = window.setTimeout(() => {
      script.remove();
      reject(new Error("زمان بارگذاری موتور سه‌بعدی به پایان رسید."));
    }, 15000);

    const cleanup = () => window.clearTimeout(timeout);

    script.addEventListener("load", () => {
      cleanup();
      Promise.race([
        window.customElements.whenDefined("model-viewer"),
        new Promise<never>((_, fail) =>
          window.setTimeout(
            () => fail(new Error("موتور سه‌بعدی در مرورگر فعال نشد.")),
            5000,
          ),
        ),
      ])
        .then(() => resolve())
        .catch(reject);
    }, { once: true });

    script.addEventListener("error", () => {
      cleanup();
      script.remove();
      reject(new Error("بارگذاری کتابخانه نمایش سه‌بعدی از این منبع ناموفق بود."));
    }, { once: true });

    document.head.appendChild(script);
  });
}

function ensureViewer(): Promise<void> {
  if (typeof window === "undefined" || window.customElements.get("model-viewer")) {
    return Promise.resolve();
  }

  if (!viewerPromise) {
    viewerPromise = (async () => {
      let lastError: unknown;
      for (const source of VIEWER_SOURCES) {
        try {
          await loadViewerSource(source);
          if (window.customElements.get("model-viewer")) return;
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError instanceof Error
        ? lastError
        : new Error("موتور نمایش سه‌بعدی در دسترس نیست.");
    })().catch((error) => {
      viewerPromise = null;
      throw error;
    });
  }

  return viewerPromise;
}

function makeTexture(
  img: HTMLImageElement,
  aspect: number,
  params: Product3DImageParams,
): string {
  const width = Math.max(512, Math.min(2048, Math.round(1024 * aspect)));
  const height = Math.round(width / aspect);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d");
  if (!context) throw new Error("مرورگر امکان ساخت بافت تصویر را ندارد.");
  if (!img.naturalWidth || !img.naturalHeight) {
    throw new Error("ابعاد تصویر محصول قابل خواندن نیست.");
  }

  context.fillStyle = params.backgroundColor;
  context.fillRect(0, 0, width, height);

  const base =
    params.fit === "cover"
      ? Math.max(width / img.naturalWidth, height / img.naturalHeight)
      : Math.min(width / img.naturalWidth, height / img.naturalHeight);
  const scale = base * params.zoom;
  const drawWidth = img.naturalWidth * scale;
  const drawHeight = img.naturalHeight * scale;

  context.drawImage(
    img,
    (width - drawWidth) / 2 + params.offsetX * width,
    (height - drawHeight) / 2 - params.offsetY * height,
    drawWidth,
    drawHeight,
  );

  return canvas.toDataURL("image/png");
}

type Props = {
  templateId: string;
  imageSrc: string;
  imageParams?: Partial<Product3DImageParams>;
  title: string;
  templateTitle?: string;
  onClose: () => void;
  preview?: boolean;
};

const DEFAULT: Product3DImageParams = {
  fit: "contain",
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
  backgroundColor: "#f3f0e9",
};

export function Product3DViewer({
  templateId,
  imageSrc,
  imageParams,
  title,
  templateTitle,
  onClose,
  preview = false,
}: Props) {
  const [ready, setReady] = useState(false);
  const [modelLoaded, setModelLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [texture, setTexture] = useState<"waiting" | "applying" | "ready" | "failed">("waiting");
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState(0);
  const [autoRotate, setAutoRotate] = useState(true);
  const [retryKey, setRetryKey] = useState(0);

  const ref = useRef<ViewerModel | null>(null);
  const applying = useRef(false);
  const template = getProduct3DTemplate(templateId);
  const params = { ...DEFAULT, ...imageParams };
  const modelUrl = "/api/3d-templates/" + encodeURIComponent(templateId) + "/model.gltf";

  const apply = useCallback(async () => {
    const element = ref.current;
    if (!element || !template || !modelLoaded || applying.current) return;

    applying.current = true;
    setTexture("applying");

    try {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.decoding = "async";
      image.src = imageSrc;

      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(
          () => reject(new Error("زمان بارگذاری تصویر محصول به پایان رسید.")),
          20000,
        );
        image.onload = () => {
          window.clearTimeout(timeout);
          resolve();
        };
        image.onerror = () => {
          window.clearTimeout(timeout);
          reject(new Error("تصویر محصول برای قرارگیری روی مدل بارگذاری نشد."));
        };
      });

      const generatedTexture = await element.createTexture(
        makeTexture(image, template.textureAspectRatio, params),
        "image/png",
      );
      const material = element.model?.materials?.find(
        (item) => item.name === template.materialName,
      );
      const target = material?.pbrMetallicRoughness?.baseColorTexture;

      if (!target) {
        throw new Error("سطح قابل‌جایگزینی تصویر در قالب سه‌بعدی پیدا نشد.");
      }

      target.setTexture(generatedTexture);
      setTexture("ready");
      setMessage("");
    } catch (error) {
      setTexture("failed");
      setMessage(
        error instanceof Error ? error.message : "قرار دادن تصویر روی مدل ناموفق بود.",
      );
    } finally {
      applying.current = false;
    }
  }, [
    template,
    imageSrc,
    params.fit,
    params.zoom,
    params.offsetX,
    params.offsetY,
    params.backgroundColor,
    modelLoaded,
  ]);

  useEffect(() => {
    let cancelled = false;

    ensureViewer()
      .then(() => {
        if (!cancelled) setReady(true);
      })
      .catch((error) => {
        if (!cancelled) {
          setFailed(true);
          setMessage(
            error instanceof Error ? error.message : "بارگذاری موتور سه‌بعدی ناموفق بود.",
          );
        }
      });

    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onEscape);

    return () => {
      cancelled = true;
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onEscape);
    };
  }, [onClose]);

  useEffect(() => {
    if (!ready) return;
    const element = ref.current;
    if (!element) return;

    let disposed = false;
    let finished = false;
    let modelAssigned = false;
    let rendererCanvas: HTMLCanvasElement | null = null;
    let modelBlobUrl: string | null = null;
    const requestController = new AbortController();

    const finish = () => {
      if (finished) return;
      finished = true;
      window.clearTimeout(loadTimeout);
    };

    const onContextLost = (event: Event) => {
      event.preventDefault();
      setFailed(true);
      setModelLoaded(false);
      setTexture("waiting");
      setMessage("ارتباط گرافیکی WebGL حین نمایش مدل قطع شد. صفحه را دوباره بارگذاری کنید.");
    };

    const onLoad = () => {
      finish();
      window.requestAnimationFrame(() => {
        if (disposed) return;

        const canvases = Array.from(
          element.shadowRoot?.querySelectorAll("canvas") ?? [],
        );
        const renderer = canvases
          .map((canvas) => ({
            canvas,
            context:
              canvas.getContext("webgl2") ??
              canvas.getContext("webgl") ??
              canvas.getContext("experimental-webgl"),
          }))
          .find((entry) => entry.context);

        rendererCanvas = renderer?.canvas ?? null;
        const dimensions = element.getDimensions?.();
        const hasGeometry =
          !!dimensions &&
          Number.isFinite(dimensions.x) &&
          Number.isFinite(dimensions.y) &&
          Number.isFinite(dimensions.z) &&
          Math.max(dimensions.x, dimensions.y, dimensions.z) > 0.001;

        if (!renderer?.context) {
          setFailed(true);
          setMessage("فایل مدل بارگذاری شد، اما موتور گرافیکی قابل دسترس برای نمایش آن پیدا نشد.");
          return;
        }
        if (!hasGeometry) {
          setFailed(true);
          setMessage("فایل مدل دریافت شد، اما هندسهٔ قابل نمایش در آن پیدا نشد.");
          return;
        }

        rendererCanvas.addEventListener("webglcontextlost", onContextLost);
        setProgress(100);
        setFailed(false);
        setModelLoaded(true);
      });
    };

    const onError = (event: Event) => {
      finish();
      const detail = (event as ViewerErrorEvent).detail;
      const type = detail?.type;
      const sourceMessage = detail?.sourceEvent?.message;
      console.error("[Risheh 3D] model-viewer error", { type, sourceMessage });
      setFailed(true);
      setMessage(
        type === "webglcontextlost"
          ? "ارتباط گرافیکی WebGL حین نمایش مدل قطع شد."
          : sourceMessage
            ? `موتور سه‌بعدی نتوانست فایل را پردازش کند: ${sourceMessage}`
            : `موتور سه‌بعدی نتوانست مدل را پردازش کند${type ? ` (\${type})` : ""}.`,
      );
    };

    const onProgress = (event: Event) => {
      const value = (event as ViewerProgressEvent).detail?.totalProgress;
      if (typeof value === "number" && Number.isFinite(value)) {
        setProgress(Math.max(0, Math.min(100, Math.round(value * 100))));
      }
    };

    const loadTimeout = window.setTimeout(() => {
      if (!element.loaded && !disposed) {
        requestController.abort();
        setFailed(true);
        setMessage(
          modelAssigned
            ? "فایل GLTF از سرور دریافت شد، اما موتور سه‌بعدی آن را در زمان مجاز آماده نکرد. جزئیات خطا در Console مرورگر ثبت شده است."
            : "پاسخ فایل مدل از سرور دریافت نشد. اتصال شبکه، وضعیت نشست ورود و پاسخ API مدل را بررسی کنید.",
        );
      }
    }, 45000);

    element.addEventListener("load", onLoad);
    element.addEventListener("error", onError);
    element.addEventListener("progress", onProgress);

    const loadModel = async () => {
      try {
        const response = await fetch(modelUrl, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          headers: { Accept: "model/gltf+json, application/json" },
          signal: requestController.signal,
        });

        if (!response.ok) {
          throw new Error(`درخواست فایل مدل از سرور با خطای HTTP ${response.status} روبه‌رو شد.`);
        }

        const contentType = response.headers.get("content-type") ?? "";
        const modelText = await response.text();
        if (!modelText.trim().startsWith("{")) {
          throw new Error(
            `سرور به‌جای فایل سه‌بعدی، پاسخ غیرمنتظره فرستاد (${contentType || "نوع محتوا نامشخص"}). ممکن است نشست دسترسی به Preview منقضی شده باشد.`,
          );
        }

        let documentData: {
          asset?: { version?: string };
          meshes?: Array<{ primitives?: unknown[] }>;
          buffers?: Array<{ uri?: string; byteLength?: number }>;
          images?: Array<{ uri?: string }>;
        };
        try {
          documentData = JSON.parse(modelText);
        } catch {
          throw new Error("پاسخ سرور فایل GLTF، JSON معتبر نیست.");
        }

        if (documentData.asset?.version !== "2.0") {
          throw new Error("نسخهٔ فایل مدل سه‌بعدی معتبر نیست؛ GLTF نسخهٔ 2.0 مورد انتظار بود.");
        }
        if (!documentData.meshes?.some((mesh) => (mesh.primitives?.length ?? 0) > 0)) {
          throw new Error("فایل GLTF دریافت شد، اما هیچ هندسه‌ای برای نمایش ندارد.");
        }
        if (!documentData.buffers?.some((buffer) => buffer.uri || (buffer.byteLength ?? 0) > 0)) {
          throw new Error("بافر هندسی مدل در فایل GLTF وجود ندارد.");
        }

        if (disposed) return;

        modelBlobUrl = URL.createObjectURL(
          new Blob([modelText], { type: "model/gltf+json" }),
        );
        modelAssigned = true;
        element.setAttribute("src", modelBlobUrl);
      } catch (error) {
        if (disposed) return;
        finish();
        console.error("[Risheh 3D] model request failed", error);
        setFailed(true);
        setMessage(
          error instanceof Error
            ? error.name === "AbortError"
              ? "زمان دریافت فایل مدل از سرور به پایان رسید."
              : error.message
            : "دریافت فایل مدل سه‌بعدی ناموفق بود.",
        );
      }
    };

    if (element.loaded) {
      onLoad();
    } else {
      void loadModel();
    }

    return () => {
      disposed = true;
      finish();
      requestController.abort();
      rendererCanvas?.removeEventListener("webglcontextlost", onContextLost);
      element.removeEventListener("load", onLoad);
      element.removeEventListener("error", onError);
      element.removeEventListener("progress", onProgress);
      if (modelBlobUrl) URL.revokeObjectURL(modelBlobUrl);
    };
  }, [ready, modelUrl, retryKey]);

  useEffect(() => {
    if (modelLoaded) void apply();
  }, [modelLoaded, apply]);

  const retry = () => {
    setFailed(false);
    setModelLoaded(false);
    setTexture("waiting");
    setMessage("");
    setProgress(0);
    setRetryKey((value) => value + 1);
  };

  if (!template) return null;

  return (
    <div
      className={cn(
        "fixed inset-0 z-[100] flex items-center justify-center bg-brand-paleBg/95 p-2 backdrop-blur-sm sm:p-5",
        preview && "z-[90]",
      )}
    >
      <div className="flex max-h-[calc(100vh-16px)] w-full max-w-[980px] flex-col overflow-hidden rounded-3xl border border-brand-borderTone bg-surface-container-lowest shadow-2xl">
        <header className="flex items-center justify-between gap-3 bg-primary px-4 py-3 text-on-primary">
          <div className="min-w-0">
            <p className="flex items-center gap-2 truncate text-sm font-bold">
              <MSymbol name="view_in_ar" size={18} className="text-tertiary-fixed-dim" />
              نمای سه‌بعدی — {title}
            </p>
            <p className="mt-1 truncate text-[10px] text-white/75">
              {templateTitle ?? template.title} • تصویر روی قالب آماده ریشه
            </p>
          </div>
          <button
            onClick={onClose}
            className="flex min-h-10 shrink-0 items-center gap-2 rounded-xl bg-white/10 px-3 text-xs font-bold hover:bg-white/20"
            aria-label="بازگشت به محصول"
          >
            <MSymbol name="arrow_back" size={17} />
            بازگشت
          </button>
        </header>

        <div className="relative min-h-[420px] h-[min(72vh,680px)] flex-1 bg-gradient-to-br from-surface-container-lowest via-brand-paleBg to-surface-container">
          {ready && !failed && (
            <model-viewer
              key={retryKey}
              ref={(node) => {
                ref.current = node as ViewerModel | null;
              }}
              alt={"نمای سه‌بعدی " + title}
              camera-controls
              auto-rotate={autoRotate}
              auto-rotate-delay="0"
              rotation-per-second="16deg"
              shadow-intensity="1"
              shadow-softness="0.8"
              exposure="1.05"
              camera-orbit="0deg 75deg 2.5m" camera-target="0m 0m 0m"
              field-of-view="35deg"
              interaction-prompt="basic"
              loading="eager"
              reveal="auto"
              touch-action="pan-y"
              style={
                {
                  width: "100%",
                  height: "100%",
                  backgroundColor: "transparent",
                  "--poster-color": "transparent",
                } as React.CSSProperties
              }
            />
          )}

          {(!ready || (!modelLoaded && !failed) || texture === "applying") && !failed && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-surface-container-lowest/75 p-6">
              <div className="h-9 w-9 animate-spin rounded-full border-2 border-outline-variant border-t-secondary" />
              <p className="text-xs font-bold text-primary">
                {!ready
                  ? "در حال آماده‌سازی موتور سه‌بعدی…"
                  : modelLoaded
                    ? "در حال قرار دادن تصویر روی مدل…"
                    : "در حال بارگذاری مدل سه‌بعدی…"}
              </p>
              {ready && !modelLoaded && (
                <div className="w-full max-w-xs">
                  <div className="h-1.5 overflow-hidden rounded-full bg-outline-variant/40">
                    <div
                      className="h-full rounded-full bg-secondary transition-all"
                      style={{ width: progress + "%" }}
                    />
                  </div>
                  <p className="mt-1 text-center text-[10px] tabular-nums text-outline">
                    {progress}٪
                  </p>
                </div>
              )}
              {imageSrc && !ready && (
                <img
                  src={imageSrc}
                  alt=""
                  className="mt-2 max-h-36 max-w-[42%] rounded-2xl object-contain opacity-70"
                />
              )}
            </div>
          )}

          {failed && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 overflow-y-auto bg-surface-container-lowest p-6 text-center">
              <img
                src={imageSrc}
                alt={title}
                className="max-h-56 max-w-[48%] rounded-2xl object-contain shadow-sm"
              />
              <MSymbol name="error" size={34} className="text-error" />
              <p className="text-sm font-bold text-primary">نمای سه‌بعدی در این مرورگر اجرا نشد</p>
              <p className="max-w-md text-xs leading-6 text-on-surface-variant">{message}</p>
              <button
                onClick={retry}
                className="mt-1 flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-on-primary"
              >
                <MSymbol name="refresh" size={16} />
                تلاش دوباره
              </button>
            </div>
          )}

          {texture === "failed" && !failed && (
            <div className="absolute bottom-4 right-4 left-4 z-20 rounded-xl bg-error-container p-3 text-xs text-on-error-container">
              مدل بارگذاری شد، اما تصویر محصول روی آن قرار نگرفت: {message}
            </div>
          )}

          {texture === "ready" && (
            <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-surface-container-lowest/90 px-4 py-2 text-[11px] text-primary shadow">
              مدل را بکشید تا از زوایای مختلف ببینید
            </div>
          )}
        </div>

        <footer className="flex items-center justify-center gap-2 bg-surface-container-low px-4 py-3">
          <button
            onClick={() => setAutoRotate((value) => !value)}
            className="flex items-center gap-2 rounded-full bg-tertiary-fixed-dim px-4 py-2.5 text-xs font-bold text-on-tertiary-fixed-variant"
          >
            <MSymbol name={autoRotate ? "pause_circle" : "play_circle"} size={17} />
            {autoRotate ? "توقف چرخش" : "چرخش خودکار"}
          </button>
          <button
            onClick={() => ref.current?.dispatchEvent(new Event("resetTurntableRotation"))}
            className="flex items-center gap-2 rounded-full bg-surface-container px-4 py-2.5 text-xs font-bold text-primary"
          >
            <MSymbol name="restart_alt" size={16} />
            زاویه اول
          </button>
        </footer>
      </div>
    </div>
  );
}

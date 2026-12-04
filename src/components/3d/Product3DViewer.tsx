"use client";

/**
 * Product3DViewer — Risheh 3D Studio storefront viewer (360° real model).
 *
 * A reusable, RTL-aware fullscreen viewer around Google's <model-viewer>
 * (v4.0.0, the exact runtime of the supplied reference HTML) rendering the
 * PROCEDURAL GLB produced by python/risheh_3d. Supports orbit-rotate, pinch/
 * wheel zoom, pan, auto-rotate, poster placeholder, loading and error states.
 *
 * Integration contract: the parent (ProductView) only opens this viewer when
 * `artwork.model3dUrl` exists — which the data layer sets exclusively for
 * artworks whose workshop holds the Gold plan AND whose model row is
 * PUBLISHED. Draft models never reach the storefront (server-enforced).
 *
 * Next.js App Router: this is a Client Component; the custom element and the
 * CDN script are injected after mount, so nothing browser-only runs during
 * server rendering.
 */

import { useEffect, useRef, useState } from "react";
import { MSymbol } from "@/components/icons";
import { cn } from "@/lib/utils";

// JSX typing for the model-viewer custom element (React 19 JSX namespace).
declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- JSX namespace augmentation is the documented way to register custom elements
  namespace JSX {
    interface IntrinsicElements {
      "model-viewer": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string;
        alt?: string;
        poster?: string;
        "camera-controls"?: boolean | string;
        "auto-rotate"?: boolean | string;
        "auto-rotate-delay"?: string | number;
        "rotation-per-second"?: string;
        "shadow-intensity"?: string;
        "shadow-softness"?: string;
        exposure?: string;
        "camera-orbit"?: string;
        "camera-target"?: string;
        "field-of-view"?: string;
        "min-field-of-view"?: string;
        "max-field-of-view"?: string;
        "interaction-prompt"?: string;
        loading?: string;
        reveal?: string;
        "touch-action"?: string;
      };
    }
  }
}

const MODEL_VIEWER_CDN =
  "https://ajax.googleapis.com/ajax/libs/model-viewer/4.0.0/model-viewer.min.js";

// Module-level singleton: inject the CDN module script exactly once, resolve
// when the custom element is defined. Every viewer instance awaits it.
let viewerScriptPromise: Promise<void> | null = null;

function ensureModelViewer(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.customElements?.get("model-viewer")) return Promise.resolve();
  if (!viewerScriptPromise) {
    viewerScriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.type = "module";
      script.src = MODEL_VIEWER_CDN;
      script.async = true;
      script.onload = () => {
        // module scripts execute asynchronously after load
        window.customElements
          .whenDefined("model-viewer")
          .then(() => resolve())
          .catch(() => reject(new Error("model-viewer failed to register")));
      };
      script.onerror = () => reject(new Error("model-viewer CDN unreachable"));
      document.head.appendChild(script);
      // Registering must happen even if onload fired before we listened.
      window.customElements.whenDefined("model-viewer").then(() => resolve());
    });
  }
  return viewerScriptPromise;
}

type Props = {
  src: string;
  title: string;
  poster?: string;
  onClose: () => void;
};

export function Product3DViewer({ src, title, poster, onClose }: Props) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [slowHint, setSlowHint] = useState(false);
  const [erroredModel, setErroredModel] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLElement>(null);

  // model-viewer fires an "error" event when the GLB itself is broken/missing.
  useEffect(() => {
    if (!ready || !viewerRef.current) return;
    const el = viewerRef.current;
    const onError = () => setErroredModel(true);
    el.addEventListener("error", onError);
    return () => el.removeEventListener("error", onError);
  }, [ready]);

  useEffect(() => {
    let cancelled = false;
    ensureModelViewer()
      .then(() => !cancelled && setReady(true))
      .catch(() => !cancelled && setFailed(true));
    const slowTimer = setTimeout(() => !cancelled && setSlowHint(true), 9000);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    document.body.style.overflow = "hidden";
    return () => {
      cancelled = true;
      clearTimeout(slowTimer);
      window.removeEventListener("keydown", esc);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[80] bg-brand-paleBg/95 backdrop-blur-sm flex items-center justify-center overflow-y-auto p-3 sm:p-5">
      <div className="w-full max-w-[980px] max-h-[calc(100vh-24px)] rounded-3xl overflow-hidden border border-brand-borderTone bg-surface-container-lowest shadow-2xl flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-3 sm:px-5 py-3 bg-primary text-on-primary border-b border-outline-variant/40">
        <div className="min-w-0">
          <p className="text-white text-sm font-bold truncate flex items-center gap-2">
            <MSymbol name="view_in_ar" size={18} className="text-tertiary-fixed-dim" />
            مدل سه‌بعدی ۳۶۰ درجه — {title}
          </p>
          <p className="text-[11px] text-on-surface-variant mt-0.5">
            مدل حجمی واقعی ساخته‌شده در استودیوی ریشه؛ برای چرخاندن بکشید، برای بزرگ‌نمایی اسکرول یا دو انگشت را باز کنید.
          </p>
        </div>
        <button
          onClick={onClose}
          aria-label="بازگشت به جزئیات محصول"
          className="min-h-10 rounded-xl bg-surface-container text-primary hover:bg-surface-container-high px-3 flex items-center justify-center gap-2 shrink-0 transition"
        >
          <MSymbol name="arrow_back" size={18} />
          <span className="text-xs font-bold">بازگشت به جزئیات محصول</span>
        </button>
      </div>

      {/* Stage */}
      <div ref={containerRef} className="relative flex-1 min-h-[420px] h-[min(72vh,680px)] overflow-hidden bg-gradient-to-br from-surface-container-lowest via-brand-paleBg to-surface-container">
        {!ready && !failed && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
            {poster && (
              <img
                src={poster}
                alt=""
                className="w-[min(60vw,320px)] rounded-2xl shadow-2xl opacity-80 ring-1 ring-white/15"
              />
            )}
            <div className="flex items-center gap-2 text-on-surface-variant text-xs">
              <span className="w-4 h-4 rounded-full border-2 border-white/30 border-t-brand-lightGold animate-spin" />
              در حال بارگذاری مدل سه‌بعدی…
            </div>
            {slowHint && (
              <p className="text-[11px] text-outline max-w-xs text-center leading-relaxed">
                اگر بارگذاری طول کشید، اینترنت قطع یا کند است؛ مدل‌های GLB ریشه در اولین بازدید دانلود و
                سپس در حافظه مرورگر نگهداری می‌شوند.
              </p>
            )}
          </div>
        )}

        {failed && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
            <MSymbol name="error" size={40} className="text-error" />
            <p className="text-white text-sm font-bold">بارگذاری موتور نمایش سه‌بعدی ناموفق بود</p>
            <p className="text-on-surface-variant text-xs max-w-sm leading-relaxed">
              این بخش برای نمایش مدل به کتابخانه model-viewer گوگل نیاز دارد. لطفاً اتصال اینترنت را بررسی
              کنید و دوباره تلاش کنید.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="mt-2 rounded-xl bg-brand-gold text-brand-darkTeal px-5 py-2.5 text-xs font-black hover:bg-brand-lightGold transition"
            >
              تلاش مجدد
            </button>
          </div>
        )}

        {ready && (
          <model-viewer
            ref={viewerRef}
            src={src}
            alt={`مدل سه‌بعدی ${title}`}
            poster={poster}
            camera-controls
            auto-rotate={autoRotate}
            auto-rotate-delay="0"
            rotation-per-second="18deg"
            shadow-intensity="1"
            shadow-softness="0.9"
            exposure="1.05"
            camera-orbit="35deg 72deg auto"
            field-of-view="auto"
            interaction-prompt="basic"
            loading="eager"
            reveal="auto"
            touch-action="pan-y"
            style={{
              width: "100%",
              height: "100%",
              backgroundColor: "transparent",
              "--poster-color": "transparent",
            } as React.CSSProperties}
            className={cn(erroredModel && "hidden")}
          />
        )}

        {ready && erroredModel && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
            <MSymbol name="error" size={38} className="text-error" />
            <p className="text-white text-sm font-bold">نمایش مدل ناموفق بود</p>
            <p className="text-on-surface-variant text-xs">
              فایل مدل ممکن است خراب باشد؛ واحد فنی ریشه مطلع شده است.
            </p>
          </div>
        )}

        {/* rotation hint overlay */}
        {ready && !erroredModel && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1.5 text-primary text-[11px] bg-surface-container-lowest/90 rounded-full px-4 py-2 ring-1 ring-outline-variant/50 pointer-events-none">
            <MSymbol name="swipe_right_alt" size={15} />
            بکشید تا محصول را از هر زاویه ببینید
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="flex items-center justify-center gap-2 px-4 pb-4 pt-3 bg-surface-container-low">
        <button
          onClick={() => setAutoRotate((v) => !v)}
          className={cn(
            "rounded-full px-5 py-2.5 text-xs font-bold flex items-center gap-2 transition shadow-lg",
            autoRotate
              ? "bg-tertiary-fixed-dim text-on-tertiary-fixed-variant hover:brightness-105"
              : "bg-surface-container text-primary hover:bg-surface-container-high"
          )}
        >
          <MSymbol name={autoRotate ? "pause_circle" : "play_circle"} size={17} />
          {autoRotate ? "توقف چرخش خودکار" : "چرخش خودکار"}
        </button>
        <button
          onClick={() => viewerRef.current?.dispatchEvent(new Event("resetTurntableRotation"))}
          className="rounded-full bg-surface-container text-primary hover:bg-surface-container-high px-5 py-2.5 text-xs font-bold flex items-center gap-2 transition"
        >
          <MSymbol name="restart_alt" size={16} />
          بازگشت به زاویه اول
        </button>
      </div>
      </div>
    </div>
  );
}
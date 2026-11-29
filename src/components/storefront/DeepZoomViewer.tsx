"use client";

/**
 * Deep-zoom viewer (trust feature #2 — «زوم تکه‌تکه»).
 *
 * A compact, dependency-free tile viewer: it reads the tile pyramid served by
 * /api/zoom (sharp on the server), lets the visitor pan (drag), zoom (wheel,
 * pinch, double-tap, buttons) and caps the zoom at the native (capped 2048px)
 * source — the full-resolution photo never leaks.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { MSymbol } from "@/components/icons";
import { cn } from "@/lib/utils";

type ZoomMeta = { width: number; height: number; maxLevel: number; tileSize: number };

type Props = {
  artworkId: string;
  imageIndex: number;
  previewUrl: string;
  title: string;
  onClose: () => void;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function DeepZoomViewer({ artworkId, imageIndex, previewUrl, title, onClose }: Props) {
  const [meta, setMeta] = useState<ZoomMeta | null>(null);
  const [failed, setFailed] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useState({ w: 0, h: 0 });
  const [zoom, setZoom] = useState(1); // 1 = fit
  const [pan, setPan] = useState({ x: 0, y: 0 }); // image-center offset from viewport center

  // ---- metadata + viewport ----
  useEffect(() => {
    let alive = true;
    fetch(`/api/zoom?art=${encodeURIComponent(artworkId)}&img=${imageIndex}&meta=1`)
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return;
        if (j.ok) setMeta(j as ZoomMeta);
        else setFailed(true);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [artworkId, imageIndex]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => setVp({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Esc closes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  const fitBase = meta && vp.w > 0 ? Math.min(vp.w / meta.width, vp.h / meta.height, 1) : 1;
  // Zoom cap: displayed width may never exceed the protected 2048px source
  // («حداکثر سطح زوم معادل ۲۰۰۰ تا ۲۵۰۰px») — the full-res photo never leaks.
  const maxZoom = meta && fitBase > 0 ? Math.min(8, 2048 / (meta.width * fitBase)) : 1;
  const dw = meta ? meta.width * fitBase * zoom : 0;
  const dh = meta ? meta.height * fitBase * zoom : 0;

  // Pan is clamped during render (never via setState-in-effect) so the image
  // cannot be dragged beyond its displayed bounds.
  const maxX = Math.max(0, (dw - vp.w) / 2);
  const maxY = Math.max(0, (dh - vp.h) / 2);
  const panX = clamp(pan.x, -maxX, maxX);
  const panY = clamp(pan.y, -maxY, maxY);

  const zoomAt = useCallback(
    (factor: number, cx?: number, cy?: number) => {
      setZoom((z0) => {
        const z1 = clamp(z0 * factor, 1, maxZoom);
        if (z1 === z0) return z0;
        setPan((p0) => {
          // keep the point under (cx, cy) stationary — cx,cy in viewport coords
          const px = cx ?? vp.w / 2;
          const py = cy ?? vp.h / 2;
          const vx = px - vp.w / 2 - p0.x;
          const vy = py - vp.h / 2 - p0.y;
          const k = z1 / z0;
          return { x: px - vp.w / 2 - vx * k, y: py - vp.h / 2 - vy * k };
        });
        return z1;
      });
    },
    [maxZoom, vp.w, vp.h]
  );

  // ---- pointer interactions (drag + pinch) ----
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number } | null>(null);
  const dragLast = useRef<{ x: number; y: number } | null>(null);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) };
      dragLast.current = null;
    } else if (pointers.current.size === 1) {
      dragLast.current = { x: e.clientX, y: e.clientY };
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const midX = (a.x + b.x) / 2 - viewportRef.current!.getBoundingClientRect().left;
      const midY = (a.y + b.y) / 2 - viewportRef.current!.getBoundingClientRect().top;
      zoomAt(dist / (pinch.current.dist || dist), midX, midY);
      pinch.current = { dist };
    } else if (dragLast.current) {
      const dx = e.clientX - dragLast.current.x;
      const dy = e.clientY - dragLast.current.y;
      dragLast.current = { x: e.clientX, y: e.clientY };
      setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
    }
  };
  const endPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 0) dragLast.current = null;
  };

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const rect = viewportRef.current!.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0022), e.clientX - rect.left, e.clientY - rect.top);
  };

  // ---- tiles at the level closest to native screen scale ----
  const level = meta
    ? clamp(Math.round(meta.maxLevel + Math.log2(Math.max(1e-6, fitBase * zoom))), 0, meta.maxLevel)
    : 0;
  const k = meta ? fitBase * zoom * 2 ** (meta.maxLevel - level) : 1; // screen px per level px
  const imgLeft = vp.w / 2 - dw / 2 + panX;
  const imgTop = vp.h / 2 - dh / 2 + panY;
  const levelW = meta ? Math.ceil(meta.width / 2 ** (meta.maxLevel - level)) : 1;
  const levelH = meta ? Math.ceil(meta.height / 2 ** (meta.maxLevel - level)) : 1;
  const tilesX = meta ? Math.ceil(levelW / meta.tileSize) : 0;
  const tilesY = meta ? Math.ceil(levelH / meta.tileSize) : 0;

  const tiles: Array<{
    key: string;
    x: number;
    y: number;
    left: number;
    top: number;
    w: number;
    h: number;
  }> = [];
  if (meta && vp.w > 0) {
    const x0 = Math.max(0, Math.floor(-imgLeft / k / meta.tileSize));
    const x1 = Math.min(tilesX - 1, Math.floor((vp.w - imgLeft) / k / meta.tileSize));
    const y0 = Math.max(0, Math.floor(-imgTop / k / meta.tileSize));
    const y1 = Math.min(tilesY - 1, Math.floor((vp.h - imgTop) / k / meta.tileSize));
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        // Edge tiles contain fewer than tileSize pixels — size them by content.
        const wPx = Math.min(meta.tileSize, levelW - tx * meta.tileSize);
        const hPx = Math.min(meta.tileSize, levelH - ty * meta.tileSize);
        tiles.push({
          key: `${level}-${tx}-${ty}`,
          x: tx,
          y: ty,
          left: imgLeft + tx * meta.tileSize * k,
          top: imgTop + ty * meta.tileSize * k,
          w: wPx * k + 1,
          h: hPx * k + 1,
        });
      }
    }
  }

  const zoomPct = Math.round(zoom * 100);

  return (
    <div className="fixed inset-0 z-[80] bg-[#071f1c]/97 backdrop-blur-md flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-3 sm:px-5 py-3 bg-[#082622]/90 border-b border-white/10">
        <div className="min-w-0">
          <p className="text-white text-sm font-bold truncate">{title}</p>
          <p className="text-[11px] text-white/60 flex items-center gap-1">
            <MSymbol name="zoom_in" size={13} />
            بزرگ‌نمایی تکه‌تکه — سطح زوم روی نسخه محافظت‌شده ۲۰۴۸px قفل است
          </p>
        </div>
        <button
          onClick={onClose}
          aria-label="بستن"
          className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 transition"
        >
          <MSymbol name="close" />
        </button>
      </div>

      {/* Viewport */}
      <div
        ref={viewportRef}
        className="relative flex-1 overflow-hidden cursor-grab active:cursor-grabbing touch-none select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onWheel={onWheel}
        onDoubleClick={(e) => {
          const rect = viewportRef.current!.getBoundingClientRect();
          zoomAt(zoom > 2 ? 1 / 2.5 : 2.5, e.clientX - rect.left, e.clientY - rect.top);
        }}
      >
        {/* low-res preview under the tiles */}
        {meta && (
          <img
            src={previewUrl}
            alt=""
            draggable={false}
            className="absolute opacity-30"
            style={{ left: imgLeft, top: imgTop, width: dw, height: dh }}
          />
        )}
        {tiles.map((t) => (
          <img
            key={t.key}
            src={`/api/zoom?art=${encodeURIComponent(artworkId)}&img=${imageIndex}&z=${level}&x=${t.x}&y=${t.y}`}
            alt=""
            draggable={false}
            loading="eager"
            className="absolute"
            style={{ left: t.left, top: t.top, width: t.w, height: t.h }}
          />
        ))}
        {!meta && !failed && (
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="flex flex-col items-center gap-3 text-white/70">
              <div className="w-10 h-10 border-3 border-white/30 border-t-brand-lightGold rounded-full animate-spin" />
              در حال آماده‌سازی کاشی‌های تصویر…
            </div>
          </div>
        )}
        {failed && (
          <div className="absolute inset-0 flex items-center justify-center">
            <p className="text-white/80 text-sm bg-white/10 rounded-xl px-4 py-3">
              تصویر برای بزرگ‌نمایی در دسترس نیست.
            </p>
          </div>
        )}

        {/* Zoom controls */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-[#07221e]/80 backdrop-blur-md rounded-full px-2 py-1.5 ring-1 ring-white/15 shadow-lg no-print">
          <button
            onClick={() => zoomAt(1.6)}
            disabled={zoom >= maxZoom}
            aria-label="بزرگ‌نمایی"
            className={cn(
              "w-10 h-10 rounded-full text-white flex items-center justify-center transition",
              zoom >= maxZoom ? "opacity-40" : "hover:bg-white/15"
            )}
          >
            <MSymbol name="zoom_in" />
          </button>
          <span className="text-xs text-white/80 font-bold tabular-nums w-12 text-center" dir="ltr">
            {zoomPct}٪
          </span>
          <button
            onClick={() => zoomAt(1 / 1.6)}
            disabled={zoom <= 1}
            aria-label="کوچک‌نمایی"
            className={cn(
              "w-10 h-10 rounded-full text-white flex items-center justify-center transition",
              zoom <= 1 ? "opacity-40" : "hover:bg-white/15"
            )}
          >
            <MSymbol name="zoom_out" />
          </button>
          <span className="w-px h-6 bg-white/20 mx-1" />
          <button
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            aria-label="بازنشانی نما"
            className="w-10 h-10 rounded-full text-white hover:bg-white/15 flex items-center justify-center transition"
          >
            <MSymbol name="restart_alt" />
          </button>
        </div>
        <p className="absolute top-3 right-1/2 translate-x-1/2 text-[11px] text-white/50 bg-[#07221e]/60 rounded-full px-3 py-1.5 pointer-events-none hidden sm:block">
          کشیدن برای جابه‌جایی • چرخ ماوس یا دو انگشت برای زوم • دوبار کلیک برای زوم سریع
        </p>
      </div>
    </div>
  );
}

"use client";

/**
 * 360° view (requirement 7) — «نمای ۳۶۰ درجه».
 *
 * A turntable-style viewer: the artwork's gallery images are distributed
 * around a virtual circle; dragging (or auto-rotate) spins the product, and
 * within each segment the frame gets a subtle 3D tilt (rotateY) so the object
 * genuinely appears to turn under the visitor's finger.
 *
 * Demo honesty: when the artwork has fewer than 12 dedicated spin frames, the
 * viewer is explicitly labeled «نمایشی» — it reconstructs the 360 experience
 * from the existing studio photos until the artisan uploads a real frame set.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { MSymbol } from "@/components/icons";
import { faNum } from "@/lib/fa";
import { cn } from "@/lib/utils";

type Props = {
  images: string[];
  title: string;
  onClose: () => void;
};

export function Spin360({ images, title, onClose }: Props) {
  const frames = images.length > 0 ? images : ["/assets/img/logo-mark.webp"];
  const seg = 360 / frames.length;
  const [angle, setAngle] = useState(0);
  const [auto, setAuto] = useState(true);
  const [dragging, setDragging] = useState(false);
  const lastX = useRef(0);

  // normalize 0..360
  const norm = ((angle % 360) + 360) % 360;
  const idx = Math.min(frames.length - 1, Math.floor(norm / seg));
  const within = (norm - idx * seg) / seg; // 0..1 inside current segment
  // tilt the frame inside the segment for a real "turning" feel
  const tilt = (within - 0.5) * -26;

  // auto-rotate
  useEffect(() => {
    if (!auto || dragging) return;
    const t = setInterval(() => setAngle((a) => a + 0.9), 40);
    return () => clearInterval(t);
  }, [auto, dragging]);

  // Esc close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    lastX.current = e.clientX;
    setDragging(true);
  };
  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      const dx = e.clientX - lastX.current;
      lastX.current = e.clientX;
      setAngle((a) => a + dx * 0.45);
    },
    [dragging]
  );
  const endDrag = () => setDragging(false);

  const demo = frames.length < 12;

  return (
    <div className="fixed inset-0 z-[80] bg-[#071f1c]/97 backdrop-blur-md flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-3 sm:px-5 py-3 bg-[#082622]/90 border-b border-white/10">
        <div className="min-w-0">
          <p className="text-white text-sm font-bold truncate flex items-center gap-2">
            <MSymbol name="view_in_ar" size={18} className="text-brand-lightGold" />
            نمای ۳۶۰ درجه — {title}
          </p>
          <p className="text-[11px] text-white/60 mt-0.5">
            {demo
              ? "نمایش نمایشی بر پایه تصاویر موجود اثر — با ارسال فریم‌های اختصاصی ۳۶۰° توسط استادکار، چرخش واقعی نمایش داده می‌شود."
              : "برای چرخاندن محصول، تصویر را به چپ یا راست بکشید."}
          </p>
        </div>
        <button
          onClick={onClose}
          aria-label="بستن نمای ۳۶۰ درجه"
          className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 transition"
        >
          <MSymbol name="close" />
        </button>
      </div>

      {/* Stage */}
      <div
        className="relative flex-1 flex items-center justify-center overflow-hidden touch-none select-none cursor-grab active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        style={{ perspective: "1300px" }}
        role="img"
        aria-label={`نمای ۳۶۰ درجه ${title}`}
      >
        <div className="absolute w-[46vmin] h-[46vmin] rounded-full bg-brand-gold/10 blur-3xl" />
        <div
          className="relative w-[78vmin] max-w-full aspect-[4/3]"
          style={{ transformStyle: "preserve-3d" }}
        >
          {frames.map((src, i) => (
            <img
              key={src + i}
              src={src}
              alt=""
              draggable={false}
              loading={i === idx ? "eager" : "lazy"}
              className="absolute inset-0 w-full h-full object-contain will-change-transform"
              style={{
                opacity: i === idx ? 1 : 0,
                transform: `rotateY(${tilt}deg) scale(1.02)`,
                transition: "opacity 170ms linear, transform 90ms linear",
                filter: "drop-shadow(0 24px 40px rgba(0,0,0,0.45))",
              }}
            />
          ))}
        </div>

        {/* ground shadow */}
        <div className="absolute bottom-[16%] w-[40vmin] h-6 rounded-full bg-black/50 blur-xl" />

        {/* rotation dial hint */}
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 pointer-events-none">
          <div className="flex items-center gap-1.5 text-white/70 text-xs bg-[#07221e]/70 rounded-full px-4 py-2 ring-1 ring-white/10">
            <MSymbol name="swipe_right_alt" size={16} />
            بکشید تا محصول بچرخد
          </div>
          <div className="text-[10px] text-white/40 tabular-nums" dir="ltr">
            {faNum(Math.round(norm))}° / ۳۶۰°
          </div>
        </div>
      </div>

      {/* Controls */}
      <div className="flex items-center justify-center gap-2 pb-5 pt-1 bg-transparent">
        <button
          onClick={() => setAuto((v) => !v)}
          className={cn(
            "rounded-full px-5 py-2.5 text-xs font-bold flex items-center gap-2 transition shadow-lg",
            auto
              ? "bg-brand-gold text-brand-darkTeal hover:bg-brand-lightGold"
              : "bg-white/10 text-white hover:bg-white/20"
          )}
        >
          <MSymbol name={auto ? "pause_circle" : "play_circle"} size={17} />
          {auto ? "توقف چرخش خودکار" : "چرخش خودکار"}
        </button>
        <button
          onClick={() => setAngle(0)}
          className="rounded-full bg-white/10 hover:bg-white/20 text-white px-5 py-2.5 text-xs font-bold flex items-center gap-2 transition"
        >
          <MSymbol name="restart_alt" size={16} />
          بازگشت به نمای اول
        </button>
      </div>
    </div>
  );
}

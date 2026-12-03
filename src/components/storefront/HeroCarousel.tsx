"use client";

/**
 * Hero carousel — homepage slideshow (RTL-aware), «بنر نقاشی‌شده» edition.
 *
 * Every slide now uses a purpose-crafted full-colour banner
 * (`/assets/img/hero/hero-*.webp`, subject on the left, open dark-teal
 * space on the right where the Persian copy sits). Compared with the old
 * version the images are shown vibrant instead of being washed into the
 * background, plus two premium touches:
 *
 *  - Ken Burns: the active banner slowly zooms while its slide is on screen.
 *  - Copy entrance: kicker / headline / description / CTA rise in with a
 *    small stagger each time the slide becomes active (keyed remount).
 *
 *  - Slides can be `bare` (no React copy overlay) for banners whose text is
 *    baked into the artwork itself — e.g. the app-install banner. The whole
 *    slide is one big accessible button, PLUS a visible gold CTA pill drawn
 *    in the banner's open space (so the slide has a real, labelled button).
 *
 *  - Click-vs-drag: pointer capture is taken only AFTER the pointer moves
 *    `DRAG_ACTIVATE` px. Capturing on pointer-down makes Chromium retarget
 *    the following `click` to this container — every button and dot inside
 *    the carousel would silently stop working. A plain press/tap (no move)
 *    therefore fires a normal click on the element under the pointer.
 *
 *  - Responsive: below `sm` a `<picture>` swap serves `imgPortrait` (a ~3:4
 *    subject crop, `hero-N-mobile.webp`) and the copy overlay anchors to the
 *    BOTTOM over it — phones see the artwork full-frame with readable copy,
 *    not a 45%-wide horizontal sliver. Bare banners' baked copy only exists
 *    in the landscape file, so on phones the React overlay copy fills in and
 *    the floating pill CTA hands over to the overlay's own button.
 *
 * Unchanged behaviour: both-ways pointer drag, timed autoplay paused on
 * hover/focus/drag, no arrows — clickable progress dots only.
 *
 * RTL note: the track is forced to `dir="ltr"` so `translateX` math stays
 * predictable, while every slide's content keeps the document's RTL
 * direction for correct Persian typography.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { faNum } from "@/lib/fa";

export type CarouselSlide = {
  id: string;
  kicker: string;
  /** Gold lead-in of the headline. */
  titleGold: string;
  /** White remainder of the headline. */
  titleWhite: string;
  desc: string;
  cta: string;
  img: string;
  /**
   * Banner artwork carries its own baked-in copy (title/desc/badges) —
   * render NO React text overlay; the whole slide acts as the CTA and a
   * visible gold pill button (labelled with `cta`) is drawn on top.
   */
  bare?: boolean;
  /** Hash-route target (e.g. "verify", "app") the CTA navigates to. */
  target?: string;
  /**
   * Optional phone-portrait crop of the banner (`hero-N-mobile.webp`, ~3:4).
   * Swapped in below the `sm` breakpoint — phones show the artwork's subject
   * full-frame instead of a 45%-wide horizontal sliver of the landscape file.
   * On these phones a bare banner's baked copy is cropped away, so the React
   * copy overlay fills in (see the `sm:hidden` overlay below).
   */
  imgPortrait?: string;
};

const AUTOPLAY_MS = 5000;
const DRAG_THRESHOLD = 60; // px of horizontal drag that counts as a slide change
const DRAG_ACTIVATE = 10; // px of movement before a press turns into a drag

/** Reactive prefers-reduced-motion (no setState-in-effect; lint-clean). */
function useReducedMotion(): boolean {
  const subscribe = useCallback((cb: () => void) => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    mq.addEventListener("change", cb);
    return () => mq.removeEventListener("change", cb);
  }, []);
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false
  );
}

export function HeroCarousel({
  slides,
  navigate,
}: {
  slides: CarouselSlide[];
  navigate: (to: string) => void;
}) {
  const [index, setIndex] = useState(0);
  const [drag, setDrag] = useState(0); // live drag offset in px
  const [dragging, setDragging] = useState(false);
  const [paused, setPaused] = useState(false);
  const reducedMotion = useReducedMotion();
  const startX = useRef(0);
  const movedRef = useRef(0); // how far the pointer travelled (px)
  const pressedRef = useRef(false); // a pointer is currently down
  const draggingRef = useRef(false); // drag mode active (sync — state lags a render)

  const count = slides.length;
  const goTo = useCallback(
    (i: number) => setIndex(((i % count) + count) % count),
    [count]
  );
  const next = useCallback(() => goTo(index + 1), [goTo, index]);
  const prev = useCallback(() => goTo(index - 1), [goTo, index]);

  // Timed autoplay — restarts on every interaction because `paused`/`dragging`
  // flip, which re-runs this effect.
  useEffect(() => {
    if (paused || dragging || count < 2) return;
    const t = setInterval(() => {
      if (!document.hidden) setIndex((i) => (i + 1) % count);
    }, AUTOPLAY_MS);
    return () => clearInterval(t);
  }, [paused, dragging, count]);

  // ---- pointer dragging (works for touch AND mouse) ----
  // A press that never moves (a plain click/tap on a CTA or a dot) must NOT
  // take pointer capture: Chromium would retarget the following `click` to
  // this container and the button would never fire. Capture only happens
  // once the pointer has really moved into a drag (DRAG_ACTIVATE).
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (count < 2) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pressedRef.current = true;
    startX.current = e.clientX;
    movedRef.current = 0;
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pressedRef.current) return;
    const delta = e.clientX - startX.current;
    if (!draggingRef.current) {
      if (Math.abs(delta) < DRAG_ACTIVATE) return; // still a click, not a drag
      draggingRef.current = true;
      setDragging(true);
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    movedRef.current = delta;
    setDrag(delta);
  };
  const endDrag = () => {
    pressedRef.current = false;
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    const delta = movedRef.current;
    setDrag(0);
    if (delta <= -DRAG_THRESHOLD) next();
    else if (delta >= DRAG_THRESHOLD) prev();
  };
  // pointerleave does NOT bubble, so React has no `Capture` variant for it —
  // use the plain handler for both drag-end and autoplay resume.
  const onLeave = () => {
    endDrag();
    setPaused(false);
  };
  // Swallow the click that follows a real drag (buttons must not fire).
  const onClickCapture = (e: React.MouseEvent) => {
    if (Math.abs(movedRef.current) > DRAG_THRESHOLD / 2) {
      e.preventDefault();
      e.stopPropagation();
      movedRef.current = 0;
    }
  };

  const slideCta = (s: CarouselSlide) => {
    if (s.target) navigate(s.target);
  };

  const offset = `calc(${-(index * 100)}% + ${drag}px)`;

  return (
    <div
      dir="ltr"
      className="relative overflow-hidden select-none"
      style={{ touchAction: "pan-y" }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={onLeave}
      onClickCapture={onClickCapture}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <div
        className="flex will-change-transform"
        style={{
          transform: `translateX(${offset})`,
          transition:
            dragging || reducedMotion
              ? "none"
              : "transform 560ms cubic-bezier(0.32, 0.08, 0.24, 1)",
        }}
      >
        {slides.map((s, i) => {
          const active = i === index;
          return (
            <div
              key={s.id}
              dir="rtl"
              className="relative min-w-full flex overflow-hidden min-h-[420px] sm:min-h-[470px] lg:min-h-[530px]"
              aria-hidden={!active}
            >
              {/* Banner. Phones (<sm) receive the portrait subject crop via
                  <picture>; md+ and desktop keep the landscape artwork.
                  Ken Burns zoom runs only while the slide is active. */}
              <div className="absolute inset-0 z-0">
                <picture>
                  {s.imgPortrait && (
                    <source
                      media="(max-width: 639.98px)"
                      srcSet={s.imgPortrait}
                    />
                  )}
                  <img
                    alt={s.bare ? s.kicker : ""}
                    src={s.img}
                    loading={i === 0 ? "eager" : "lazy"}
                    fetchPriority={i === 0 ? "high" : "auto"}
                    decoding="async"
                    draggable={false}
                    className={cn(
                      "w-full h-full object-cover",
                      // Bare banners carry their copy in the artwork's right half —
                      // at sm–lg the viewport crops horizontally, so anchor the
                      // window to the right edge to keep the baked text intact.
                      s.bare && "object-right lg:object-center",
                      active && !reducedMotion && "hero-kenburns"
                    )}
                  />
                </picture>
                {/* readability gradient. Phones (<sm) anchor the copy to the
                    BOTTOM over the portrait crop, so the dark side faces up
                    from the bottom edge and covers the full width. From sm the
                    copy sits right (RTL) over the landscape banner again.
                    Bare slides keep it lighter above sm — their artwork IS the
                    message; but on phones the bare slide renders the React
                    overlay copy, so it needs the full protection there. */}
                <div
                  className={cn(
                    "absolute inset-0 bg-gradient-to-t from-[#082622] via-[#0a302b]/60 to-transparent sm:bg-gradient-to-l sm:from-[#082622]",
                    s.bare && "sm:from-[#082622]/70 sm:via-[#0a302b]/25"
                  )}
                />
                {/* bottom shade — taller on phones where the copy is bottom-
                    anchored; keeps the text and the progress dots readable. */}
                <div
                  className={cn(
                    "absolute inset-x-0 bottom-0 h-56 sm:h-28 bg-gradient-to-t from-[#071f1c]/70 to-transparent",
                    s.bare && "sm:h-20 sm:from-[#071f1c]/55"
                  )}
                />
              </div>

              {/* Copy — remounted per active slide so the entrance animations
                  replay on every visit.
                  · Phones (<sm): bottom-anchored over the portrait crop so the
                    subject stays visible above the text.
                  · Bare banners: their baked copy only exists in the landscape
                    artwork, so on phones (<sm, portrait crop) the React copy
                    overlay fills in — hidden from sm up, where the baked copy
                    + floating pill CTA take over. */}
              {active && (
                <div
                  key={`copy-${index}`}
                  className={cn(
                    "relative z-10 w-full lg:w-[52%] p-6 pb-16 sm:p-8 sm:pb-10 md:p-14 flex flex-col items-start justify-end sm:justify-center text-right",
                    s.bare && "z-20 sm:hidden"
                  )}
                >
                  <div className="hero-rise hero-rise-1 mb-3 text-brand-gold/85 flex items-center gap-2">
                    <span className="w-8 h-px bg-brand-gold" />
                    <span className="text-xs font-semibold tracking-wider drop-shadow-sm">
                      {s.kicker}
                    </span>
                  </div>
                  <h2 className="hero-rise hero-rise-2 text-3xl md:text-5xl font-black text-white leading-tight mb-4 tracking-tight drop-shadow-lg">
                    <span className="text-brand-lightGold">{s.titleGold}</span>
                    {s.titleWhite ? ` ${s.titleWhite}` : ""}
                  </h2>
                  <p className="hero-rise hero-rise-3 text-gray-100 text-sm md:text-base mb-6 md:mb-8 font-light max-w-md leading-relaxed drop-shadow-md">
                    {s.desc}
                  </p>
                  <button
                    onClick={() => slideCta(s)}
                    className="hero-rise hero-rise-4 inline-flex items-center gap-3 bg-gradient-to-l from-brand-gold to-brand-lightGold hover:from-amber-500 hover:to-brand-gold text-brand-darkTeal font-bold px-6 md:px-8 py-3 md:py-3.5 rounded-full shadow-lg hover:shadow-xl transition-all transform hover:-translate-y-0.5 text-sm md:text-base"
                  >
                    <span>{s.cta}</span>
                    <svg
                      className="w-4 h-4 transform rotate-180"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2.5}
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path d="M14 5l7 7m0 0l-7 7m7-7H3" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </div>
              )}

              {/* Bare banner → the whole slide is the CTA (keyboard-reachable,
                  click-safe thanks to the parent's drag-swallow logic). From sm
                  up a floating gold pill sits in the artwork's open copy space
                  (under the baked store badges). On phones the pill is hidden —
                  the mobile overlay copy above carries its own CTA button. */}
              {s.bare && (
                <>
                  <button
                    onClick={() => slideCta(s)}
                    tabIndex={active ? 0 : -1}
                    aria-label={s.cta}
                    className="absolute inset-0 z-10 cursor-pointer"
                  />
                  {active && (
                    <button
                      key={`bare-cta-${index}`}
                      onClick={() => slideCta(s)}
                      className="hero-rise hero-rise-4 absolute bottom-[7%] right-[6%] lg:right-[8%] z-20 hidden sm:inline-flex items-center gap-3 bg-gradient-to-l from-brand-gold to-brand-lightGold hover:from-amber-500 hover:to-brand-gold text-brand-darkTeal font-bold px-6 md:px-8 py-3 md:py-3.5 rounded-full shadow-xl hover:shadow-2xl transition-all transform hover:-translate-y-0.5 text-sm md:text-base cursor-pointer"
                    >
                      <span>{s.cta}</span>
                      <svg
                        className="w-4 h-4 transform rotate-180"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2.5}
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                      >
                        <path d="M14 5l7 7m0 0l-7 7m7-7H3" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Position bar — deliberately NO arrows: clickable dots + autoplay progress.
          The active dot fills over AUTOPLAY_MS so visitors can see when the next
          slide arrives; hover/focus/drag pauses both the timer and the fill. */}
      {count > 1 && (
        <div
          dir="ltr"
          className="absolute bottom-3 sm:bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 bg-[#07221e]/55 backdrop-blur-md rounded-full px-3 py-2 ring-1 ring-white/15 shadow-lg"
        >
          {slides.map((s, i) => {
            const active = i === index;
            return (
              <button
                key={s.id}
                onClick={() => goTo(i)}
                tabIndex={active ? 0 : -1}
                aria-label={`اسلاید ${i + 1} از ${count}: ${s.kicker}`}
                aria-current={active}
                className={cn(
                  "relative overflow-hidden rounded-full transition-all duration-300 h-2",
                  active ? "w-8 bg-white/30" : "w-2 bg-white/45 hover:bg-white/75"
                )}
              >
                {active && !paused && !dragging && !reducedMotion && (
                  <span
                    key={`fill-${index}`}
                    className="absolute inset-y-0 right-0 bg-brand-lightGold rounded-full dot-progress-fill"
                  />
                )}
                {active && (paused || dragging || reducedMotion) && (
                  <span className="absolute inset-0 bg-brand-lightGold rounded-full" />
                )}
              </button>
            );
          })}
          <span className="text-[10px] font-bold text-white/70 px-1 tabular-nums" aria-hidden="true">
            {faNum(index + 1)}/{faNum(count)}
          </span>
        </div>
      )}
    </div>
  );
}

"use client";

/**
 * Faint QR watermark (trust feature #3) — rendered over the main product image.
 *
 * The QR encodes the in-site verification deep link (`/#/verify/<کد اثر>`) so
 * anyone can scan the printed/photo'd artwork and land directly on the Risheh
 * verification page for that exact product.
 *
 * Feature 4 (scan quality):
 *  - Canvas is rendered at 2× its display size (crisp downscaling, no blur).
 *  - Error correction raised to «Q» (~25% recoverable damage) so a partially
 *    obscured/washed-out watermark still scans.
 *  - A proper quiet zone (marginSize) and a brighter chip behind the modules
 *    keep contrast high; opacity lifted from 0.45 → 0.62 for out-of-the-box
 *    scannability without zooming, while the artwork stays the hero.
 */

import { useCallback, useSyncExternalStore } from "react";
import { QRCodeCanvas } from "qrcode.react";

/** Reactive window.location.origin — "" on the server (relative URL then). */
function useOrigin(): string {
  const subscribe = useCallback(() => () => {}, []);
  return useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => ""
  );
}

function useVerifyUrl(code: string): string {
  const origin = useOrigin();
  return `${origin}/#/verify/${code}`;
}

export function verifyUrlFor(code: string): string {
  if (typeof window === "undefined") return `/#/verify/${code}`;
  return `${window.location.origin}/#/verify/${code}`;
}

export function ArtworkQrBadge({
  code,
  size = 104,
  className,
}: {
  code: string;
  size?: number;
  className?: string;
}) {
  const url = useVerifyUrl(code);

  return (
    <div
      title={`اسکن QR برای استعلام اصالت اثر ${code}`}
      className={`absolute z-10 pointer-events-none select-none ${className ?? ""}`}
    >
      <div className="bg-white/75 backdrop-blur-[0.5px] rounded-lg p-1.5 shadow-md border border-white/90 opacity-70">
        {/* Rendered at 2× display size for a sharp, zoom-free scan. */}
        <QRCodeCanvas
          value={url}
          size={size * 2}
          level="Q"
          bgColor="rgba(255,255,255,1)"
          fgColor="#0e3b36"
          marginSize={2}
          style={{ width: size, height: size, display: "block" }}
        />
      </div>
    </div>
  );
}

/**
 * Fully-visible QR used on the certificate card, verify page and the PDF.
 * High error correction («H») + generous quiet zone + 2× supersampled canvas
 * so it scans straight off the printed card / screen without any zoom.
 */
export function ArtworkQrSolid({ code, size = 128 }: { code: string; size?: number }) {
  const url = useVerifyUrl(code);
  return (
    <div className="bg-white rounded-xl p-2.5 border-2 border-brand-gold/60 shadow-sm">
      <QRCodeCanvas
        value={url}
        size={size * 2}
        level="H"
        bgColor="#ffffff"
        fgColor="#0e3b36"
        marginSize={2}
        style={{ width: size, height: size, display: "block" }}
      />
    </div>
  );
}

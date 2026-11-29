"use client";

/**
 * Faint QR watermark (trust feature #3) — rendered over the main product image.
 *
 * The QR encodes the in-site verification deep link (`/#/verify/<کد اثر>`) so
 * anyone can scan the printed/photo'd artwork and land directly on the Risheh
 * verification page for that exact product. It is intentionally low-opacity
 * («کمرنگ») so the artwork stays the hero; the chip background keeps it
 * scannable in real photos.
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
  size = 84,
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
      <div className="bg-white/60 backdrop-blur-[0.5px] rounded-lg p-1 shadow-sm border border-white/70 opacity-45">
        <QRCodeCanvas
          value={url}
          size={size}
          level="M"
          bgColor="rgba(255,255,255,0)"
          fgColor="#0e3b36"
          marginSize={0}
        />
      </div>
    </div>
  );
}

/** Fully-visible QR used on the certificate card and verify page. */
export function ArtworkQrSolid({ code, size = 108 }: { code: string; size?: number }) {
  const url = useVerifyUrl(code);
  return (
    <div className="bg-white rounded-xl p-2 border-2 border-brand-gold/60 shadow-sm">
      <QRCodeCanvas value={url} size={size} level="M" bgColor="#ffffff" fgColor="#0e3b36" marginSize={0} />
    </div>
  );
}

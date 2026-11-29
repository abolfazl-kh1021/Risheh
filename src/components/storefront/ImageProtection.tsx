"use client";

import { useEffect } from "react";

/**
 * Download protection for site imagery (product photos, zoom tiles, QR badges).
 *
 * Stops the easy paths — right-click «Save image as», drag-to-desktop,
 * long-press menus on touch devices, and copy of the image element:
 *  - contextmenu is suppressed when the target is an <img> or a <canvas>
 *    (the deep-zoom viewer renders tiles onto canvas);
 *  - dragstart is suppressed for <img>;
 *  - copy is suppressed when the selection contains an <img>;
 *  - CSS (globals.css) disables touch-callout / user-drag / user-select for
 *    images so mobile long-press menus never appear in the first place.
 *
 * This is a deterrent layer for honest users — no browser can make images
 * truly unretrievable once they are displayed.
 */
export function ImageProtection() {
  useEffect(() => {
    const isProtectedTarget = (t: EventTarget | null): boolean =>
      t instanceof HTMLImageElement || t instanceof HTMLCanvasElement;

    const onContextMenu = (e: MouseEvent) => {
      if (isProtectedTarget(e.target)) e.preventDefault();
    };
    const onDragStart = (e: DragEvent) => {
      if (e.target instanceof HTMLImageElement) e.preventDefault();
    };
    const onCopy = (e: ClipboardEvent) => {
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0) {
        const frag = selection.getRangeAt(0).cloneContents();
        if (frag.querySelector && frag.querySelector("img")) e.preventDefault();
      }
    };

    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("dragstart", onDragStart);
    document.addEventListener("copy", onCopy);
    return () => {
      document.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("dragstart", onDragStart);
      document.removeEventListener("copy", onCopy);
    };
  }, []);

  return null;
}

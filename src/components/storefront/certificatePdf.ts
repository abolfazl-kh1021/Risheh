/**
 * Feature 3 — REAL, always-populated authenticity-card PDF.
 *
 * The old flow relied on the browser's print-to-PDF with a visibility hack;
 * depending on the browser it could yield an empty page (backgrounds dropped,
 * white text on white paper, `position:fixed` clipping…). This module instead
 * renders the certificate onto an offscreen <canvas> at A4-landscape print
 * resolution and embeds that full-bleed artwork into a real PDF via jsPDF:
 *
 *  - The user presses «دانلود PDF» and receives a .pdf file — no print dialog.
 *  - Every element is drawn programmatically, so the PDF can never be blank.
 *  - Persian text is rendered with the already-loaded Vazirmatn webfont via
 *    canvas (native Arabic shaping + RTL), QR via the `qrcode` package at
 *    high error-correction (feature 4).
 *  - Feature 5: when the card is opened from a paid order, the buyer's data
 *    (name / phone / city / order number / card serial) is already baked in.
 */

import { faDate, faPrice } from "@/lib/fa";
import { verifyUrlFor } from "@/components/storefront/ArtworkQrBadge";
import type { CertificateData } from "@/components/storefront/CertificateCard";

const TEAL = "#0e3b36";
const TEAL_DARK = "#07221e";
const TEAL_SOFT = "#9fc7c0";
const GOLD = "#d9b36a";
const GOLD_LIGHT = "#f6ecd4";
const INK = "#17302c";
const MUTED = "#6b7f7b";
const BOX_BG = "#f3f7f6";
const BOX_STROKE = "#d8e3e0";

const W = 2339; // A4 landscape @ ~200dpi
const H = 1654;

function isAsciiOnly(s: string): boolean {
  return /^[\x00-\x7F]*$/.test(s);
}

function clip(s: string, max: number): string {
  if (!s) return "—";
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Draw text with automatic direction handling (Persian → rtl, ASCII → ltr). */
function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  opts: { align?: CanvasTextAlign; size: number; weight?: number | string; color: string; ascii?: boolean }
) {
  ctx.save();
  ctx.font = `${opts.weight ?? 400} ${opts.size}px Vazirmatn, Tahoma, sans-serif`;
  ctx.fillStyle = opts.color;
  ctx.textAlign = opts.align ?? "right";
  ctx.textBaseline = "alphabetic";
  ctx.direction = opts.ascii || isAsciiOnly(text) ? "ltr" : "rtl";
  ctx.fillText(text, x, y);
  ctx.restore();
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function ensureFonts() {
  if (typeof document === "undefined" || !document.fonts) return;
  try {
    await Promise.all([
      document.fonts.load("400 20px Vazirmatn"),
      document.fonts.load("700 28px Vazirmatn"),
      document.fonts.load("900 56px Vazirmatn"),
    ]);
  } catch {
    /* fall back to Tahoma silently */
  }
}

async function makeQrDataUrl(url: string): Promise<string | null> {
  try {
    const QRCode = (await import("qrcode")).default;
    return await QRCode.toDataURL(url, {
      width: 720,
      margin: 2,
      errorCorrectionLevel: "H",
      color: { dark: "#0e3b36", light: "#ffffff" },
    });
  } catch {
    return null;
  }
}

/** Draw artwork image with object-fit: cover semantics. */
function drawCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (img.naturalWidth - sw) / 2;
  const sy = (img.naturalHeight - sh) / 2;
  ctx.save();
  roundRect(ctx, x, y, w, h, 24);
  ctx.clip();
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  ctx.restore();
}

type FieldDef = { label: string; value: string; ascii?: boolean; strong?: boolean };

function drawField(
  ctx: CanvasRenderingContext2D,
  f: FieldDef,
  x: number,
  y: number,
  w: number,
  h: number
) {
  roundRect(ctx, x, y, w, h, 18);
  ctx.fillStyle = BOX_BG;
  ctx.fill();
  ctx.strokeStyle = BOX_STROKE;
  ctx.lineWidth = 2;
  ctx.stroke();

  drawText(ctx, f.label, x + w - 24, y + 42, { size: 22, color: MUTED });
  drawText(ctx, f.value, x + w - 24, y + 86, {
    size: f.strong ? 32 : 28,
    weight: f.strong ? 900 : 700,
    color: f.strong ? TEAL : INK,
    ascii: f.ascii,
  });
}

/**
 * Render the full certificate to a canvas and hand back the canvas.
 * Exported separately so the UI can show a live preview if ever needed.
 */
export async function renderCertificateCanvas(d: CertificateData): Promise<HTMLCanvasElement> {
  await ensureFonts();
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const RIGHT = W - 72;

  // ---- Page background -------------------------------------------------
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);

  // ---- Header band -----------------------------------------------------
  const grad = ctx.createLinearGradient(W, 0, 0, 0);
  grad.addColorStop(0, "#0a332f");
  grad.addColorStop(1, TEAL_DARK);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, 208);
  ctx.fillStyle = GOLD;
  ctx.fillRect(0, 208, W, 6);

  const logo = await loadImage("/assets/img/logo-mark.webp");
  if (logo) {
    ctx.save();
    roundRect(ctx, RIGHT - 132, 40, 132, 128, 20);
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fill();
    ctx.drawImage(logo, RIGHT - 122, 50, 112, 108);
    ctx.restore();
  }
  drawText(ctx, "ریشه", RIGHT - 160, 108, { size: 60, weight: 900, color: "#ffffff" });
  drawText(ctx, "گنجینه هنرهای دستی و اصیل ایران", RIGHT - 160, 158, { size: 26, color: TEAL_SOFT });

  drawText(ctx, "کارت اصالت و شناسنامه دیجیتال اثر", 72, 104, { size: 40, weight: 900, color: GOLD, align: "left" });
  drawText(ctx, "RISHEH DIGITAL AUTHENTICITY CARD", 72, 156, { size: 22, color: TEAL_SOFT, align: "left", ascii: true });

  // ---- Left column: artwork image + QR ---------------------------------
  const colW = 470;
  const img = d.image ? await loadImage(d.image) : null;
  if (img) drawCover(ctx, img, 72, 262, colW, colW);
  else {
    roundRect(ctx, 72, 262, colW, colW, 24);
    ctx.fillStyle = BOX_BG;
    ctx.fill();
    ctx.strokeStyle = BOX_STROKE;
    ctx.stroke();
    drawText(ctx, "تصویر اثر", 72 + colW / 2, 262 + colW / 2, { size: 26, color: MUTED, align: "center" });
  }
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 3;
  roundRect(ctx, 72, 262, colW, colW, 24);
  ctx.stroke();

  const qr = await makeQrDataUrl(verifyUrlFor(d.code));
  const qrSize = 330;
  const qrX = 72 + (colW - qrSize) / 2;
  let qrY = 262 + colW + 34;
  if (qr) {
    const qrImg = await loadImage(qr);
    if (qrImg) {
      roundRect(ctx, qrX - 14, qrY - 14, qrSize + 28, qrSize + 28, 18);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
    }
  }
  drawText(ctx, "اسکن کد QR برای استعلام برخط اصالت همین اثر در سامانه ریشه", 72 + colW / 2, qrY + qrSize + 40, {
    size: 22,
    color: MUTED,
    align: "center",
  });

  // ---- Right column: fields --------------------------------------------
  const infoRight = RIGHT;
  const infoLeft = 72 + colW + 56;
  const infoW = infoRight - infoLeft;
  const colGap = 28;
  const fieldW = (infoW - colGap) / 2;
  const fieldH = 118;
  let y = 262;

  drawText(ctx, "مشخصات اثر", infoRight, y + 12, { size: 30, weight: 900, color: "#186969" });
  y += 44;

  const productFields: FieldDef[] = [
    { label: "کد یکتای اثر", value: clip(d.code, 28), ascii: true, strong: true },
    { label: "کد هولوگرام اصالت", value: clip(d.hologramCode ?? "—", 28), ascii: true, strong: true },
    { label: "عنوان اثر", value: clip(d.title, 46) },
    { label: "استادکار / فروشنده تاییدشده", value: clip(d.artisan, 46) },
    { label: "خاستگاه", value: clip(d.province ?? "—", 40) },
    { label: "تاریخ ثبت / صدور", value: d.issuedAt ? faDate(d.issuedAt) : "—" },
    { label: "ابعاد", value: clip(d.dimensions ?? "—", 40) },
    { label: "متریال", value: clip(d.materials ?? "—", 40) },
  ];
  if (typeof d.price === "number" && d.price > 0) {
    productFields.push({ label: "ارزش‌گذاری رسمی", value: `${faPrice(d.price)} تومان` });
    productFields.push({ label: "سال ساخت", value: clip(d.yearMade ?? "—", 40) });
  }

  for (let i = 0; i < productFields.length; i++) {
    // RTL grid: first cell of each row sits on the right column.
    const row = Math.floor(i / 2);
    const isRightCol = i % 2 === 0;
    const fx = isRightCol ? infoRight - fieldW : infoLeft;
    drawField(ctx, productFields[i], fx, y + row * (fieldH + 20), fieldW, fieldH);
  }
  y += Math.ceil(productFields.length / 2) * (fieldH + 20) + 14;

  // ---- Buyer & ownership section (feature 5 — auto-filled on purchase) --
  if (d.buyer) {
    drawText(ctx, "مشخصات دارنده کارت (خریدار)", infoRight, y + 12, { size: 30, weight: 900, color: "#186969" });
    y += 44;
    const buyerFields: FieldDef[] = [
      { label: "نام دارنده کارت", value: clip(d.buyer.name, 40), strong: true },
      { label: "شماره تماس خریدار", value: clip(d.buyer.phone, 28), ascii: true, strong: true },
      { label: "شهر تحویل", value: clip(d.buyer.city ?? "—", 40) },
      { label: "شماره سفارش", value: clip(d.orderNumber ?? "—", 34), ascii: true },
      { label: "شماره سریال کارت اصالت", value: clip(d.serialCode ?? "—", 34), ascii: true, strong: true },
      { label: "تاریخ صدور کارت", value: d.issuedAt ? faDate(d.issuedAt) : "—" },
    ];
    for (let i = 0; i < buyerFields.length; i++) {
      const row = Math.floor(i / 2);
      const isRightCol = i % 2 === 0;
      const fx = isRightCol ? infoRight - fieldW : infoLeft;
      drawField(ctx, buyerFields[i], fx, y + row * (fieldH + 20), fieldW, fieldH);
    }
    y += 3 * (fieldH + 20) + 10;
  }

  // ---- Footer band ------------------------------------------------------
  const footY = H - 190;
  ctx.fillStyle = GOLD_LIGHT;
  ctx.fillRect(0, footY, W, 190);
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, footY);
  ctx.lineTo(W, footY);
  ctx.stroke();

  drawText(ctx, "اصالت این اثر در پایگاه‌داده سامانه ریشه ثبت شده است؛ استعلام برخط با کد اثر یا اسکن QR.", RIGHT, footY + 66, {
    size: 26,
    weight: 700,
    color: TEAL,
  });
  drawText(ctx, "این کارت همراه سفارش (نسخه چاپی) ارائه می‌شود و نسخه دیجیتال آن همیشه در حساب کاربری شماست.", RIGHT, footY + 112, {
    size: 24,
    color: MUTED,
  });
  drawText(ctx, "risheh.ir", RIGHT, footY + 158, { size: 28, weight: 900, color: TEAL, ascii: true });

  // Approval seal (left)
  ctx.save();
  ctx.translate(150, footY + 95);
  ctx.rotate(-0.1);
  ctx.beginPath();
  ctx.arc(0, 0, 62, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(24,105,105,0.12)";
  ctx.fill();
  ctx.strokeStyle = "#186969";
  ctx.lineWidth = 4;
  ctx.stroke();
  drawText(ctx, "تایید اصالت", 0, 0, { size: 24, weight: 900, color: "#186969", align: "center" });
  drawText(ctx, "RISHEH LAB", 0, 28, { size: 16, weight: 700, color: "#186969", align: "center", ascii: true });
  ctx.restore();
  drawText(ctx, "نمونه نمایشی سامانه ریشه", 150, footY + 178, { size: 18, color: MUTED, align: "center" });

  return canvas;
}

/** Build and download the certificate PDF (client-side, no server roundtrip). */
export async function downloadCertificatePdf(d: CertificateData): Promise<void> {
  const canvas = await renderCertificateCanvas(d);
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
  // Full-bleed A4 landscape: 297 × 210 mm.
  pdf.addImage(canvas.toDataURL("image/jpeg", 0.94), "JPEG", 0, 0, 297, 210, undefined, "FAST");
  const safeCode = d.code.replace(/[^\w-]/g, "");
  pdf.save(`Risheh-Certificate-${safeCode}.pdf`);
}

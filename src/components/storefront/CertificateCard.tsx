"use client";

/**
 * Digital authenticity card (trust feature #3 / requirement 6) —
 * «کارت مخصوص اینترنتی همراه با ثبت کالا».
 *
 * - Rendered with the Risheh palette, print-ready (A4 landscape via
 *   body.printing-certificate CSS in globals.css).
 * - Every artwork carries its unique code + hologram code; the QR points to
 *   the on-site verify page so a forger cannot fake the destination.
 * - The card is previewed on the product page and downloadable as a REAL PDF
 *   (canvas-rendered via certificatePdf.ts — feature 3) from the verify page
 *   and the buyer's orders list.
 * - Feature 5: when opened from a paid order, the card is auto-filled with
 *   the buyer's data + card serial (no manual input anywhere).
 */

import { useEffect, useState } from "react";
import { MSymbol } from "@/components/icons";
import { faDate, faPrice } from "@/lib/fa";
import { ArtworkQrSolid } from "@/components/storefront/ArtworkQrBadge";
import { downloadCertificatePdf } from "@/components/storefront/certificatePdf";

export type CertificateData = {
  code: string;
  hologramCode?: string | null;
  title: string;
  image?: string | null;
  artisan: string;
  province?: string | null;
  dimensions?: string | null;
  materials?: string | null;
  yearMade?: string | null;
  price?: number | null;
  issuedAt?: string | null;
  /** Feature 5 — auto-filled buyer/ownership info (present on paid orders). */
  buyer?: { name: string; phone: string; city?: string | null } | null;
  orderNumber?: string | null;
  serialCode?: string | null;
};

export function CertificateCard({ d }: { d: CertificateData }) {
  return (
    <div className="certificate-card bg-surface-container-lowest rounded-3xl overflow-hidden border-2 border-brand-gold/70 shadow-xl w-full max-w-4xl mx-auto">
      {/* Header band */}
      <div className="bg-gradient-to-l from-primary-container via-[#0a332f] to-primary text-surface-bright px-5 py-3.5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <img src="/assets/img/logo-mark.webp" alt="نشان ریشه" className="w-10 h-10 rounded-lg bg-surface-bright/10 object-contain p-1" />
          <div>
            <p className="font-black text-lg leading-none">ریشه</p>
            <p className="text-[10px] text-on-primary-container mt-1">گنجینه هنرهای دستی و اصیل ایران</p>
          </div>
        </div>
        <div className="text-left">
          <p className="text-sm font-black text-brand-lightGold">کارت اصالت و شناسنامه دیجیتال اثر</p>
          <p className="text-[10px] text-on-primary-container mt-0.5">RISHEH DIGITAL AUTHENTICITY CARD</p>
        </div>
      </div>

      <div className="p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-4">
        {/* Info side */}
        <div className="flex flex-col gap-3 min-w-0">
          <div className="grid grid-cols-2 gap-2">
            <CertField icon="tag" label="کد یکتای اثر" value={d.code} strong />
            <CertField icon="qr_code_2" label="کد هولوگرام اصالت" value={d.hologramCode ?? "—"} strong />
            <CertField icon="interests" label="عنوان اثر" value={d.title} />
            <CertField icon="palette" label="استادکار / فروشنده تاییدشده" value={d.artisan} />
            <CertField icon="location_on" label="خاستگاه" value={d.province ?? "—"} />
            <CertField icon="calendar_today" label="تاریخ ثبت / صدور" value={d.issuedAt ? faDate(d.issuedAt) : "—"} />
            <CertField icon="straighten" label="ابعاد" value={d.dimensions ?? "—"} />
            <CertField icon="layers" label="متریال" value={d.materials ?? "—"} />
          </div>
          {typeof d.price === "number" && d.price > 0 && (
            <CertField icon="payments" label="ارزش‌گذاری رسمی (تومان)" value={faPrice(d.price)} />
          )}

          {/* Feature 5 — auto-filled buyer & ownership band */}
          {d.buyer && (
            <div className="rounded-xl border-2 border-secondary/40 bg-secondary/5 p-3">
              <p className="text-[11px] font-black text-secondary flex items-center gap-1.5 mb-2">
                <MSymbol name="how_to_reg" size={15} />
                مشخصات دارنده کارت (خریدار) — به‌صورت خودکار پس از خرید ثبت شد
              </p>
              <div className="grid grid-cols-2 gap-2">
                <CertField icon="person" label="نام دارنده کارت" value={d.buyer.name} />
                <CertField icon="call" label="شماره تماس خریدار" value={d.buyer.phone} ltr />
                <CertField icon="location_city" label="شهر تحویل" value={d.buyer.city ?? "—"} />
                <CertField icon="receipt_long" label="شماره سفارش" value={d.orderNumber ?? "—"} ltr />
                <CertField icon="workspace_premium" label="شماره سریال کارت اصالت" value={d.serialCode ?? "—"} ltr strong />
                <CertField icon="event_available" label="تاریخ صدور کارت" value={d.issuedAt ? faDate(d.issuedAt) : "—"} />
              </div>
            </div>
          )}

          <div className="mt-auto flex items-end justify-between gap-3 pt-2 border-t border-dashed border-outline-variant/50">
            <div className="text-[10px] text-on-surface-variant leading-relaxed">
              <p className="flex items-center gap-1 font-bold text-secondary">
                <MSymbol name="verified" size={13} />
                اصالت این اثر در پایگاه‌داده سامانه ریشه ثبت شده است.
              </p>
              <p className="mt-1">
                استعلام برخط: اسکن کد QR یا مراجعه به صفحه «استعلام اصالت» در وب‌سایت ریشه و وارد کردن کد اثر.
              </p>
              <p className="mt-1 font-bold text-primary">risheh.ir</p>
            </div>
            <div className="text-center shrink-0">
              <div className="w-28 h-10 rounded-lg border border-outline-variant/40 bg-surface-bright flex items-center justify-center text-[10px] text-outline">
                مهر و امضای استادکار
              </div>
            </div>
          </div>
        </div>

        {/* Image + QR side */}
        <div className="flex flex-col items-center gap-2.5 w-full sm:w-44 shrink-0">
          <div className="w-full aspect-square rounded-2xl overflow-hidden border-2 border-brand-gold/50 bg-surface-container-low">
            {d.image ? (
              <img src={d.image} alt={d.title} className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-outline">
                <MSymbol name="image" size={32} />
              </div>
            )}
          </div>
          <ArtworkQrSolid code={d.code} size={104} />
          <p className="text-[9px] text-outline text-center leading-snug">
            اسکن کنید تا صفحه اصالت همین اثر در سامانه ریشه باز شود
          </p>
        </div>
      </div>

      {/* Footer */}
      <div className="bg-tertiary-fixed/30 border-t border-tertiary-fixed-dim/40 px-5 py-2 flex items-center justify-between flex-wrap gap-1">
        <p className="text-[10px] text-on-tertiary-fixed-variant">
          این کارت همراه سفارش (نسخه چاپی) ارائه می‌شود و نسخه دیجیتال آن همیشه در حساب کاربری شماست.
        </p>
        <p className="text-[10px] font-bold text-on-tertiary-fixed-variant flex items-center gap-1">
          <MSymbol name="science" size={12} />
          نمونه نمایشی سامانه ریشه
        </p>
      </div>
    </div>
  );
}

function CertField({
  icon,
  label,
  value,
  strong,
  ltr,
}: {
  icon: string;
  label: string;
  value: string;
  strong?: boolean;
  ltr?: boolean;
}) {
  return (
    <div className="bg-surface-container-low rounded-xl p-2.5 border border-outline-variant/30 min-w-0">
      <p className="text-[9px] text-outline flex items-center gap-1">
        <MSymbol name={icon} size={12} />
        {label}
      </p>
      <p
        className={`mt-0.5 truncate ${strong ? "font-black text-primary text-sm" : "font-bold text-on-surface text-xs"}`}
        dir={ltr ? "ltr" : "auto"}
        title={value}
      >
        {value}
      </p>
    </div>
  );
}

/**
 * Full-screen overlay with download-PDF / print actions — used by the verify
 * page and the orders list. «دانلود PDF» renders a REAL, always-populated
 * PDF (certificatePdf.ts) instead of relying on the browser print pipeline.
 */
export function CertificateOverlay({
  d,
  onClose,
}: {
  d: CertificateData;
  onClose: () => void;
}) {
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const downloadPdf = async () => {
    setPdfBusy(true);
    setPdfError(null);
    try {
      await downloadCertificatePdf(d);
    } catch {
      setPdfError("ساخت PDF ناموفق بود؛ لطفاً دوباره تلاش کنید یا از گزینه چاپ مرورگر استفاده کنید.");
    } finally {
      setPdfBusy(false);
    }
  };

  const print = () => {
    document.body.classList.add("printing-certificate");
    const cleanup = () => {
      document.body.classList.remove("printing-certificate");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1500); // safety net if afterprint doesn't fire
    }, 80);
  };

  // Esc-to-close + scroll lock
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[90] bg-[#071f1c]/95 backdrop-blur-md overflow-y-auto p-3 sm:p-6">
      <div className="certificate-no-print max-w-4xl mx-auto flex items-center justify-between gap-2 mb-3 flex-wrap">
        <div className="text-surface-bright">
          <p className="text-sm font-bold">کارت اصالت اثر {d.code}</p>
          <p className="text-[11px] text-white/60">
            فایل PDF با کیفیت چاپ (A4 افقی) مستقیم دانلود می‌شود — بدون نیاز به پرینت مرورگر.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            onClick={downloadPdf}
            disabled={pdfBusy}
            className="bg-brand-gold hover:bg-brand-lightGold text-brand-darkTeal font-bold text-xs rounded-xl px-4 py-2.5 flex items-center gap-2 transition shadow disabled:opacity-60"
          >
            <MSymbol name="picture_as_pdf" size={16} />
            {pdfBusy ? "در حال ساخت PDF…" : "دانلود PDF کارت اصالت"}
          </button>
          <button
            onClick={print}
            className="bg-white/10 hover:bg-white/20 text-white font-bold text-xs rounded-xl px-3 py-2.5 flex items-center gap-2 transition"
            title="چاپ از طریق مرورگر"
          >
            <MSymbol name="print" size={16} />
            چاپ
          </button>
          <button
            onClick={onClose}
            aria-label="بستن"
            className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition"
          >
            <MSymbol name="close" />
          </button>
        </div>
      </div>
      {pdfError && (
        <p className="certificate-no-print max-w-4xl mx-auto mb-2 text-[11px] rounded-lg bg-error-container/40 text-on-error-container px-3 py-2">
          {pdfError}
        </p>
      )}
      <div className="certificate-print-area py-2">
        <CertificateCard d={d} />
      </div>
    </div>
  );
}

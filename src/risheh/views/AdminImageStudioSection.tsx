"use client";

import { useCallback, useEffect, useState } from "react";
import { StudioApiSettings } from "@/components/admin/StudioApiSettings";
import { KnockoutStudioSettings } from "@/components/admin/KnockoutStudioSettings";
import { MSymbol } from "@/components/icons";
import { useToast } from "@/hooks/use-toast";

type ImageAsset = {
  id: string;
  status: "UPLOADING" | "QUEUED" | "PROCESSING" | "READY_FOR_REVIEW" | "FAILED";
  contentType: string;
  originalBytes: number;
  processedBytes: number | null;
  errorMessage: string | null;
  createdAt: string;
  originalUrl: string | null;
  processedUrl: string | null;
  sellerName: string;
  sellerContact: string | null;
  artwork: { id: string; code: string; title: string } | null;
};

function bytes(value: number | null): string {
  if (!value) return "—";
  return value >= 1024 * 1024 ? (value / (1024 * 1024)).toFixed(1) + " MB" : Math.ceil(value / 1024) + " KB";
}

export function AdminImageStudioSection({ navigate }: { navigate: (to: string) => void }) {
  const { toast } = useToast();
  const [assets, setAssets] = useState<ImageAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);\n  const [activeProvider, setActiveProvider] = useState<"IMAGE" | "KNOCKOUT">("IMAGE");
  const [prompt, setPrompt] = useState("Preserve the exact product shown in the original image, including its shape, proportions, craftsmanship, materials, colors, patterns, labels and fine details. Remove only the existing background and place the unchanged product in a clean, premium, neutral studio scene with soft natural lighting and a subtle realistic shadow. Do not add, remove, redesign or distort any part of the product. Do not add text, logos, props or extra objects.");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/image-studio/assets", { cache: "no-store" });
      const json = await response.json() as { ok: boolean; assets?: ImageAsset[]; error?: string };
      if (!response.ok || !json.ok) throw new Error(json.error || "دریافت صف تصاویر ناموفق بود.");
      setAssets(json.assets || []);
    } catch (error) {
      toast({ title: "خطا در دریافت تصاویر", description: error instanceof Error ? error.message : "خطای نامشخص", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, 15000);
    return () => window.clearInterval(timer);
  }, [load]);

  const process = async (asset: ImageAsset) => {
    setProcessingId(asset.id);
    try {
      const response = await fetch("/api/admin/image-studio/assets/" + asset.id + "/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, providerStudio: activeProvider }),
      });
      const json = await response.json() as { ok: boolean; message?: string; error?: string };
      if (!response.ok || !json.ok) throw new Error(json.error || "پردازش تصویر ناموفق بود.");
      toast({ title: "استودیوی تصاویر هوشمند", description: json.message || "خروجی آماده بررسی است." });
      await load();
    } catch (error) {
      toast({ title: "پردازش ناموفق", description: error instanceof Error ? error.message : "خطای نامشخص", variant: "destructive" });
      await load();
    } finally {
      setProcessingId(null);
    }
  };

  const decide = async (asset: ImageAsset, decision: "APPROVE" | "REJECT", variant: "ORIGINAL" | "PROCESSED") => {
    setBusyId(asset.id);
    try {
      const response = await fetch("/api/admin/image-studio/assets/" + asset.id + "/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, variant }),
      });
      const json = await response.json() as { ok: boolean; message?: string; error?: string };
      if (!response.ok || !json.ok) throw new Error(json.error || "ثبت تصمیم ناموفق بود.");
      toast({ title: "بررسی تصویر", description: json.message || "تصمیم ثبت شد." });
      await load();
    } catch (error) {
      toast({ title: "خطا", description: error instanceof Error ? error.message : "خطای نامشخص", variant: "destructive" });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="bg-surface-container-lowest rounded-2xl elevation-1 p-4 flex flex-col gap-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="font-headline-sm text-primary font-bold">استودیوی تصاویر هوشمند</h2>
          <p className="text-xs text-on-surface-variant mt-1">مقایسه‌ی عکس اصلی با خروجی استودیویی؛ فقط نسخه‌ی تاییدشده برای بازدیدکنندگان قابل نمایش است.</p>
        </div>
        <button onClick={() => void load()} disabled={loading} className="px-3 py-2 rounded-lg bg-surface-container text-primary text-xs font-bold flex items-center gap-1.5 disabled:opacity-50">
          <MSymbol name="refresh" size={15} />
          تازه‌سازی صف
        </button>
      </div>

      <StudioApiSettings studio="IMAGE" title="استودیوی تصاویر هوشمند" onTestSuccess={() => void load()} />
      <KnockoutStudioSettings assets={assets} />

      <section className="rounded-xl border border-outline-variant/40 bg-surface-container-low p-3">
        <label className="mb-1.5 block text-[11px] font-bold text-on-surface-variant">دستور پردازش تصویر (Prompt)</label>
        <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={2} className="w-full rounded-xl border border-outline-variant/60 bg-surface-container-lowest px-3 py-2 text-xs text-primary outline-none focus:border-secondary" />
        <p className="mt-1 text-[10px] text-outline">این دستور برای خروجی تصویر استفاده می‌شود. برای نتیجه بهتر در Photoroom، دستور را به انگلیسی بنویسید و جزئیات واقعی محصول را دقیق مشخص کنید.</p>
      </section>

      {loading ? (
        <p className="text-sm text-on-surface-variant text-center py-8">در حال دریافت تصاویر…</p>
      ) : assets.length === 0 ? (
        <div className="text-center py-10 text-on-surface-variant">
          <MSymbol name="check_circle" size={34} className="mx-auto mb-2 text-secondary" />
          <p className="text-sm font-bold">تصویر آماده‌ی بررسی وجود ندارد.</p>
          <p className="text-xs mt-1">تصاویر جدید پس از بارگذاری در این قسمت قرار می‌گیرند و مدیر می‌تواند از API ذخیره‌شده برای تولید خروجی استفاده کند.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {assets.map((asset) => (
            <article key={asset.id} className="rounded-2xl border border-outline-variant/50 overflow-hidden">
              <div className="p-3 bg-surface-container-low flex items-start justify-between gap-2 flex-wrap">
                <div className="text-xs">
                  <p className="font-bold text-primary">{asset.artwork?.title || "تصویر هنوز به اثری متصل نشده است"}</p>
                  <p className="text-outline mt-1">{asset.sellerName} {asset.sellerContact ? "• " + asset.sellerContact : ""}</p>
                  {asset.artwork && <p className="text-outline mt-0.5" dir="ltr">{asset.artwork.code}</p>}
                </div>
                <span className={asset.status === "FAILED" ? "rounded-full px-2.5 py-1 bg-error-container text-on-error-container text-[10px] font-bold" : "rounded-full px-2.5 py-1 bg-tertiary-fixed text-on-tertiary-fixed text-[10px] font-bold"}>
                  {asset.status === "FAILED" ? "پردازش ناموفق" :
                    asset.status === "UPLOADING" ? "در حال بارگذاری" :
                    asset.status === "QUEUED" ? "در صف پردازش API" :
                    asset.status === "PROCESSING" ? "در حال پردازش با API" :
                    "در انتظار بررسی مدیر"}
                </span>
                {asset.artwork && (
                  <button onClick={() => navigate("product/" + asset.artwork!.id)} className="rounded-lg border border-secondary/40 bg-secondary/5 px-2.5 py-1.5 text-[10px] font-bold text-secondary">
                    جزئیات محصول
                  </button>
                )}
              </div>

              {asset.status === "FAILED" && (
                <div className="mx-3 mt-3 rounded-xl bg-error-container/50 text-on-error-container p-3 text-xs">
                  {asset.errorMessage || "پردازش تصویر با خطا روبه‌رو شده است."}
                </div>
              )}
              {["UPLOADING", "QUEUED", "PROCESSING"].includes(asset.status) ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-primary mb-2">تصویر اصلی ({bytes(asset.originalBytes)})</p>
                    <div className="aspect-square bg-surface-container-low rounded-xl overflow-hidden flex items-center justify-center">
                      {asset.originalUrl ? <img src={asset.originalUrl} alt="تصویر اصلی فروشنده" className="w-full h-full object-contain" /> : <p className="text-xs text-outline">آپلود تصویر کامل نشده است.</p>}
                    </div>
                  </div>
                  <div className="min-w-0 flex items-center justify-center text-center">
                    <div className="text-xs text-on-surface-variant">
                      {asset.status === "UPLOADING" ? "فروشنده هنوز بارگذاری تصویر را کامل نکرده است." :
                        asset.status === "QUEUED" ? "تصویر در فضای داخلی ریشه ذخیره شده است؛ برای شروع، API را تنظیم و دکمه پردازش را بزنید." :
                        "درخواست تصویر به سرویس هوش مصنوعی ارسال شده است."}
                      {asset.status === "QUEUED" && (
                        <button disabled={processingId === asset.id} onClick={() => void process(asset)} className="mt-3 rounded-lg bg-primary px-3 py-2 text-[11px] font-bold text-on-primary disabled:opacity-50">
                          {processingId === asset.id ? "در حال پردازش…" : "پردازش با API تنظیم‌شده"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ) : asset.status === "FAILED" ? (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-primary mb-2">تصویر اصلی ({bytes(asset.originalBytes)})</p>
                      <div className="aspect-square bg-surface-container-low rounded-xl overflow-hidden">
                        {asset.originalUrl ? <img src={asset.originalUrl} alt="تصویر اصلی فروشنده" className="w-full h-full object-contain" /> : <p className="text-xs text-outline">تصویر اصلی در دسترس نیست.</p>}
                      </div>
                    </div>
                    <div className="min-w-0 flex items-center justify-center">
                      <p className="text-xs text-outline">خروجی استودیویی به‌دلیل خطای پردازش موجود نیست.</p>
                    </div>
                  </div>
                  <div className="px-3 pb-3 flex flex-wrap gap-2">
                    <button disabled={processingId === asset.id} onClick={() => void process(asset)} className="px-3 py-2 rounded-lg bg-primary text-on-primary text-xs font-bold disabled:opacity-50">
                      {processingId === asset.id ? "در حال پردازش…" : "تلاش مجدد با API"}
                    </button>
                    <button disabled={busyId === asset.id} onClick={() => void decide(asset, "APPROVE", "ORIGINAL")} className="px-3 py-2 rounded-lg bg-primary text-on-primary text-xs font-bold disabled:opacity-50">
                      تایید تصویر اصلی
                    </button>
                    <button disabled={busyId === asset.id} onClick={() => void decide(asset, "REJECT", "ORIGINAL")} className="px-3 py-2 rounded-lg bg-error-container text-on-error-container text-xs font-bold disabled:opacity-50">
                      رد تصویر
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-primary mb-2">تصویر اصلی <span className="font-normal text-outline">({bytes(asset.originalBytes)})</span></p>
                      <div className="aspect-square bg-surface-container-low rounded-xl overflow-hidden flex items-center justify-center">
                        {asset.originalUrl ? <img src={asset.originalUrl} alt="تصویر اصلی فروشنده" className="w-full h-full object-contain" /> : <p className="text-xs text-outline">تصویر اصلی در دسترس نیست.</p>}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-primary mb-2">خروجی استودیویی <span className="font-normal text-outline">({bytes(asset.processedBytes)})</span></p>
                      <div className="aspect-square bg-surface-container-low rounded-xl overflow-hidden flex items-center justify-center">
                        {asset.processedUrl ? <img src={asset.processedUrl} alt="خروجی استودیویی هوش مصنوعی" className="w-full h-full object-contain" /> : <p className="text-xs text-outline">خروجی هنوز آماده نیست.</p>}
                      </div>
                    </div>
                  </div>
                  <div className="px-3 pb-3 flex flex-wrap gap-2">
                    <button disabled={busyId === asset.id || !asset.processedUrl} onClick={() => void decide(asset, "APPROVE", "PROCESSED")} className="px-3 py-2 rounded-lg bg-primary text-on-primary text-xs font-bold disabled:opacity-50">
                      تایید خروجی استودیویی
                    </button>
                    <button disabled={busyId === asset.id} onClick={() => void decide(asset, "APPROVE", "ORIGINAL")} className="px-3 py-2 rounded-lg bg-surface-container text-primary text-xs font-bold disabled:opacity-50">
                      تایید تصویر اصلی
                    </button>
                    <button disabled={busyId === asset.id} onClick={() => void decide(asset, "REJECT", "ORIGINAL")} className="px-3 py-2 rounded-lg bg-error-container text-on-error-container text-xs font-bold disabled:opacity-50">
                      رد تصویر
                    </button>
                  </div>
                  <p className="px-3 pb-3 text-[10px] text-outline">فایل اصلی در فضای خصوصی ریشه باقی می‌ماند. تأیید یکی از دو نسخه، همان نسخه را برای نمایش عمومی انتخاب می‌کند.</p>
                </>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

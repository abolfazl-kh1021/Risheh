"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { MSymbol } from "@/components/icons";
import { faDateTime } from "@/lib/fa";
import type { AppData, ArtworkDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";

type Props = { data: AppData; refresh: () => void };
type SetupStatus = { imageKitReady: boolean; agentTokenReady: boolean };
type ModelRow = {
  id: string;
  productId: string;
  generationMethod: string;
  generationProvider: string | null;
  generationProgress: number;
  generationStage: string | null;
  generationError: string | null;
  generationAttempts: number;
  hasModel: boolean;
  imageIndex: number;
  previewUrl: string | null;
  status: string;
  adminNotes: string | null;
  rejectionReason: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  product: { id: string; title: string; code: string; images: string[]; sellerName: string; sellerPlanId: string };
};

const STATUS: Record<string, { title: string; className: string }> = {
  PENDING: { title: "در صف تولید", className: "bg-surface-container text-on-surface-variant" },
  PROCESSING: { title: "در حال تولید", className: "bg-tertiary-fixed text-on-tertiary-fixed-variant" },
  READY_FOR_REVIEW: { title: "آماده بازبینی", className: "bg-secondary/15 text-secondary" },
  APPROVED: { title: "تأییدشده", className: "bg-primary-fixed text-on-primary-fixed-variant" },
  PUBLISHED: { title: "منتشرشده", className: "bg-secondary/15 text-secondary" },
  REJECTED: { title: "ردشده", className: "bg-error-container text-on-error-container" },
  FAILED: { title: "ناموفق", className: "bg-error-container text-on-error-container" },
};

export function AdminStudio3DSection({ data, refresh }: Props) {
  const { toast } = useToast();
  const products = useMemo(
    () => data.artworks.filter((artwork) => artwork.status === "PUBLISHED" && artwork.seller.planId === "gold"),
    [data.artworks],
  );
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ArtworkDTO | null>(null);
  const [imageIndex, setImageIndex] = useState(0);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [setup, setSetup] = useState<SetupStatus>({ imageKitReady: false, agentTokenReady: false });
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<ModelRow | null>(null);
  const [reason, setReason] = useState("");

  const image = selected?.images[imageIndex] ?? selected?.images[0] ?? "";
  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return products
      .filter((product) => !q ||
        product.title.toLocaleLowerCase().includes(q) ||
        product.code.toLocaleLowerCase().includes(q) ||
        product.seller.name.toLocaleLowerCase().includes(q) ||
        (product.seller.shopTitle ?? "").toLocaleLowerCase().includes(q))
      .slice(0, 80);
  }, [products, query]);

  const reload = useCallback(async (productId?: string) => {
    try {
      const response = await fetch(
        "/api/admin/3d-models" + (productId ? "?productId=" + encodeURIComponent(productId) : ""),
        { cache: "no-store" },
      );
      const json = await response.json();
      if (response.ok && json.ok) {
        setModels(json.models as ModelRow[]);
        if (json.configuration) setSetup(json.configuration as SetupStatus);
      }
    } catch (error) {
      console.error("[admin-3d] refresh failed", error);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (!selected) return;
    setImageIndex(0);
    void reload(selected.id);
  }, [selected, reload]);

  const rows = models.filter((model) => model.productId === selected?.id);
  const hasActiveJob = rows.some((model) => model.status === "PENDING" || model.status === "PROCESSING");

  useEffect(() => {
    if (!hasActiveJob || !selected) return;
    const timer = window.setInterval(() => { void reload(selected.id); }, 5000);
    return () => window.clearInterval(timer);
  }, [hasActiveJob, selected, reload]);

  const generate = async () => {
    if (!selected || !image || busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/admin/3d-models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: selected.id, imageIndex }),
      });
      const json = await response.json();
      if (!response.ok || !json.ok) {
        toast({ title: "ثبت درخواست ناموفق بود", description: json.error || "خطای نامشخص", variant: "destructive" });
        return;
      }
      toast({ title: "درخواست تولید ثبت شد", description: json.message });
      await reload(selected.id);
      refresh();
    } catch {
      toast({ title: "خطای ارتباط", description: "ثبت درخواست تولید مدل انجام نشد.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const act = async (model: ModelRow, action: string, rejectionReason?: string) => {
    try {
      const response = await fetch("/api/admin/3d-models/" + model.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, rejectionReason }),
      });
      const json = await response.json();
      if (!response.ok || !json.ok) {
        toast({ title: "عملیات ناموفق", description: json.error || "خطای نامشخص", variant: "destructive" });
        return false;
      }
      toast({ title: "مدیریت مدل سه‌بعدی", description: json.message });
      if (selected) await reload(selected.id);
      refresh();
      return true;
    } catch {
      toast({ title: "خطای ارتباط", description: "ارتباط با سرور برقرار نشد.", variant: "destructive" });
      return false;
    }
  };

  const remove = async (model: ModelRow) => {
    const response = await fetch("/api/admin/3d-models/" + model.id, { method: "DELETE" });
    const json = await response.json();
    if (response.ok && json.ok) {
      toast({ title: "نسخه حذف شد", description: json.message });
      if (selected) await reload(selected.id);
    } else {
      toast({ title: "حذف ناموفق", description: json.error, variant: "destructive" });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-2xl border border-secondary/20 bg-secondary/5 p-4">
        <div className="flex items-start gap-3">
          <MSymbol name="view_in_ar" size={25} className="text-secondary" />
          <div className="min-w-0">
            <h2 className="font-headline-sm font-bold text-primary">استودیوی هوشمند مدل سه‌بعدی</h2>
            <p className="mt-1 text-xs leading-6 text-on-surface-variant">
              تصویر واقعی محصول را انتخاب کنید. Notebook خصوصی Google Colab مدل Stable Fast 3D را روی GPU تولید می‌کند و فایل GLB خصوصی را به ریشه برمی‌گرداند؛ مدل آماده پس از بازبینی شما منتشر می‌شود. Powered by Stability AI.
            </p>
            <a
              href="https://colab.research.google.com/github/abolfazl-kh1021/Risheh/blob/feature/storefront-disputes-gold-360/colab/Risheh_Private_Stable_Fast_3D.ipynb"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-2 rounded-xl border border-secondary/30 bg-surface-container-low px-3 py-2 text-[11px] font-bold text-secondary hover:bg-secondary/10"
            >
              باز کردن Notebook خصوصی در Google Colab
              <MSymbol name="open_in_new" size={15} />
            </a>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-[10px]">
          <span className="rounded-full bg-surface-container px-2.5 py-1 text-on-surface-variant">بدون قالب آماده</span>
          <span className="rounded-full bg-surface-container px-2.5 py-1 text-on-surface-variant">پردازش GPU رایگان با سهمیه محدود</span>
          <span className="rounded-full bg-surface-container px-2.5 py-1 text-on-surface-variant">ذخیرهٔ خصوصی GLB در ImageKit</span>
        </div>
      </section>

      {(!setup.imageKitReady || !setup.agentTokenReady) && (
        <section className="rounded-2xl border border-error/25 bg-error-container/40 p-4">
          <div className="flex items-start gap-2">
            <MSymbol name="warning" size={20} className="text-error" />
            <div className="flex-1">
              <b className="text-xs text-on-error-container">تنظیمات لازم برای تولید کامل نیست</b>
              <ul className="mt-2 list-disc space-y-1 pr-4 text-[11px] leading-5 text-on-error-container">
                {!setup.imageKitReady && <li>در Vercel متغیرهای IMAGEKIT_PUBLIC_KEY، IMAGEKIT_PRIVATE_KEY و IMAGEKIT_URL_ENDPOINT را برای Preview و Production مقداردهی کنید.</li>}
                {!setup.agentTokenReady && <li>در Vercel متغیر IMAGE_STUDIO_AGENT_TOKEN را تنظیم کنید و همان مقدار را در Secret با نام RISHEH_AGENT_TOKEN در Colab ذخیره کنید.</li>}
              </ul>
            </div>
          </div>
        </section>
      )}
      <section className="rounded-2xl bg-surface-container-lowest p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-bold text-primary">
            <MSymbol name="inventory_2" className="text-secondary" />۱) انتخاب محصول طلایی
          </h3>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="جستجوی نام، کد یا فروشنده…"
            className="w-full max-w-xs rounded-xl border border-outline-variant/60 bg-surface-container-low px-3 py-2 text-xs text-primary outline-none focus:border-secondary"
          />
        </div>
        {filtered.length === 0 ? (
          <p className="py-8 text-center text-xs text-outline">محصول منتشرشده‌ای از فروشندگان طلایی پیدا نشد.</p>
        ) : (
          <div className="grid max-h-80 grid-cols-1 gap-2 overflow-y-auto md:grid-cols-2 xl:grid-cols-3">
            {filtered.map((product) => (
              <button
                key={product.id}
                onClick={() => setSelected(product)}
                className={cn(
                  "flex items-center gap-3 rounded-xl border p-2.5 text-right transition",
                  selected?.id === product.id ? "border-secondary bg-secondary/10" : "border-outline-variant/50 hover:border-secondary/60",
                )}
              >
                <img src={product.images[0] ?? ""} alt="" className="h-12 w-12 rounded-lg object-cover" />
                <span className="min-w-0 flex-1">
                  <b className="block truncate text-xs text-primary">{product.title}</b>
                  <small className="block truncate text-[10px] text-outline">{product.code} • {product.seller.shopTitle ?? product.seller.name}</small>
                </span>
                <span className="rounded-full bg-tertiary-fixed px-2 py-1 text-[9px] font-black text-on-tertiary-fixed-variant">طلایی</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {selected && (
        <>
          <section className="grid grid-cols-1 gap-4 rounded-2xl bg-surface-container-lowest p-4 shadow-sm lg:grid-cols-[minmax(0,1fr)_280px]">
            <div>
              <h3 className="mb-3 flex items-center gap-2 font-bold text-primary">
                <MSymbol name="image" className="text-secondary" />۲) انتخاب تصویر مرجع
              </h3>
              <p className="mb-3 text-xs leading-6 text-on-surface-variant">
                بهتر است تصویر از روبه‌رو، واضح، با نور مناسب و بدون اشیای مزاحم باشد. اگر پس‌زمینه ساده باشد، حذف سوژه دقیق‌تر انجام می‌شود.
              </p>
              <div className="mb-3 flex flex-wrap gap-2">
                {selected.images.map((src, index) => (
                  <button
                    key={src + index}
                    onClick={() => setImageIndex(index)}
                    className={cn("overflow-hidden rounded-lg border-2", imageIndex === index ? "border-secondary" : "border-transparent")}
                  >
                    <img src={src} alt={"تصویر " + (index + 1)} className="h-20 w-20 object-cover" />
                  </button>
                ))}
              </div>
              <button
                onClick={() => void generate()}
                disabled={busy || !image || hasActiveJob}
                className="flex items-center gap-2 rounded-xl bg-primary px-4 py-3 text-xs font-bold text-on-primary hover:bg-primary-container disabled:opacity-50"
              >
                <MSymbol name="auto_awesome" size={17} />
                {busy ? "در حال ثبت درخواست…" : hasActiveJob ? "برای این محصول کاری در جریان است" : "تولید مدل سه‌بعدی از همین تصویر"}
              </button>
              <p className="mt-3 text-[10px] leading-5 text-outline">
                با فشردن این دکمه، عکس برای Notebook خصوصی Colab در صف قرار می‌گیرد. سپس باید Notebook را باز کنید و سلول «پردازش یک درخواست» را اجرا کنید.
              </p>
            </div>
            <div className="rounded-2xl bg-surface-container-low p-3">
              <p className="mb-2 text-xs font-bold text-primary">تصویر انتخاب‌شده</p>
              <img src={image} alt={selected.title} className="aspect-square w-full rounded-xl bg-white object-contain" />
              <p className="mt-2 text-[10px] text-on-surface-variant">{selected.title}</p>
              <p className="text-[10px] text-outline">{selected.code} • {selected.seller.shopTitle ?? selected.seller.name}</p>
            </div>
          </section>

          <section className="rounded-2xl bg-surface-container-lowest p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="flex items-center gap-2 font-bold text-primary"><MSymbol name="history" className="text-secondary" />۳) صف تولید، نسخه‌ها و انتشار</h3>
              <button onClick={() => void reload(selected.id)} className="text-[11px] text-secondary">بروزرسانی</button>
            </div>
            {rows.length === 0 ? (
              <p className="py-8 text-center text-xs text-outline">برای این محصول هنوز مدل هوش مصنوعی تولید نشده است.</p>
            ) : (
              <div className="flex flex-col gap-3">
                {rows.map((model) => {
                  const status = STATUS[model.status] ?? { title: model.status, className: "bg-surface-container text-outline" };
                  const imageSrc = model.previewUrl || model.product.images[model.imageIndex] || model.product.images[0] || "";
                  const progress = Math.max(0, Math.min(100, model.generationProgress || 0));
                  return (
                    <article key={model.id} className="rounded-xl border border-outline-variant/40 bg-surface-container-low p-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <img src={imageSrc} alt="" className="h-14 w-14 rounded-lg bg-white object-cover" />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-primary">مدل هوش مصنوعی • نسخه {model.version}</p>
                          <p className="mt-1 text-[10px] text-outline">{faDateTime(model.createdAt)}</p>
                          <p className="mt-1 text-[10px] text-on-surface-variant">{model.generationStage || "—"}</p>
                        </div>
                        <span className={cn("rounded-full px-2.5 py-1 text-[10px] font-bold", status.className)}>{status.title}</span>
                      </div>
                      {(model.status === "PENDING" || model.status === "PROCESSING") && (
                        <div className="mt-3">
                          <div className="mb-1 flex justify-between text-[10px] text-on-surface-variant">
                            <span>{model.status === "PENDING" ? "در انتظار دریافت توسط Notebook خصوصی Colab" : "پیشرفت پردازش"}</span>
                            <span>{progress}٪</span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-surface-container">
                            <div className="h-full rounded-full bg-secondary transition-all" style={{ width: progress + "%" }} />
                          </div>
                        </div>
                      )}
                      {model.generationError && (
                        <p className="mt-2 rounded-lg bg-error-container/70 p-2 text-[10px] leading-5 text-on-error-container">{model.generationError}</p>
                      )}
                      {model.rejectionReason && (
                        <p className="mt-2 rounded-lg bg-error-container/70 p-2 text-[10px] leading-5 text-on-error-container">{model.rejectionReason}</p>
                      )}
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {model.hasModel && (
                          <>
                            <button onClick={() => setPreview(model.id)} className="rounded-lg bg-surface-container px-2.5 py-2 text-[10px] font-bold text-primary">پیش‌نمایش ۳۶۰ درجه</button>
                            <a href={"/api/admin/3d-models/" + model.id + "/html"} target="_blank" rel="noreferrer" className="rounded-lg bg-surface-container px-2.5 py-2 text-[10px] font-bold text-primary">بازکردن HTML</a>
                            <a href={"/api/admin/3d-models/" + model.id + "/html?download=1"} className="rounded-lg bg-surface-container px-2.5 py-2 text-[10px] font-bold text-primary">دانلود HTML مستقل</a>
                          </>
                        )}
                        {model.status === "READY_FOR_REVIEW" && (
                          <>
                            <button onClick={() => void act(model, "approve")} className="rounded-lg bg-primary px-3 py-2 text-[10px] font-bold text-on-primary">تأیید مدل</button>
                            <button onClick={() => { setRejecting(model); setReason(""); }} className="rounded-lg border border-error/30 px-3 py-2 text-[10px] font-bold text-error">رد مدل</button>
                          </>
                        )}
                        {model.status === "APPROVED" && (
                          <button onClick={() => void act(model, "publish")} className="rounded-lg bg-secondary px-3 py-2 text-[10px] font-bold text-white">انتشار در فروشگاه</button>
                        )}
                        {model.status === "PUBLISHED" && (
                          <button onClick={() => void act(model, "unpublish")} className="rounded-lg bg-surface-container px-3 py-2 text-[10px] font-bold text-primary">توقف انتشار</button>
                        )}
                        {model.status === "FAILED" && (
                          <button onClick={() => void act(model, "retry")} className="rounded-lg bg-primary px-3 py-2 text-[10px] font-bold text-on-primary">تلاش مجدد</button>
                        )}
                        {["FAILED", "REJECTED"].includes(model.status) && (
                          <button onClick={() => void remove(model)} className="rounded-lg bg-error-container px-3 py-2 text-[10px] font-bold text-on-error-container">حذف نسخه</button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {rejecting && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-surface-container-lowest p-4 shadow-xl">
            <h3 className="font-bold text-primary">رد مدل سه‌بعدی</h3>
            <p className="mt-1 text-xs text-on-surface-variant">علت رد را ثبت کنید تا در سابقهٔ نسخه نگهداری شود.</p>
            <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} className="mt-3 w-full rounded-xl border border-outline-variant p-3 text-xs text-primary" />
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={() => setRejecting(null)} className="rounded-xl px-4 py-2 text-xs text-outline">انصراف</button>
              <button
                disabled={!reason.trim()}
                onClick={async () => { if (await act(rejecting, "reject", reason.trim())) setRejecting(null); }}
                className="rounded-xl bg-error px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >ثبت رد</button>
            </div>
          </div>
        </div>
      )}

      {preview && (
        <div className="fixed inset-0 z-[80] flex flex-col bg-black/70 p-3 md:p-6" role="dialog" aria-label="پیش‌نمایش مدل سه‌بعدی">
          <div className="mx-auto flex w-full max-w-5xl items-center justify-between pb-2 text-white">
            <b className="text-sm">پیش‌نمایش مدل واقعی تولیدشده از تصویر</b>
            <button onClick={() => setPreview(null)} className="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-bold hover:bg-white/25">بستن</button>
          </div>
          <iframe
            key={preview}
            title="پیش‌نمایش نمای ۳۶۰ درجه"
            src={"/api/admin/3d-models/" + preview + "/html"}
            className="mx-auto w-full max-w-5xl flex-1 rounded-2xl border-0 bg-white"
          />
        </div>
      )}
    </div>
  );
}

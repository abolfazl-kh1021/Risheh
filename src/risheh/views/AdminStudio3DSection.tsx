"use client";

/**
 * Admin — «استودیو مدل سه‌بعدی» section (Risheh 3D Studio).
 *
 * Workflow implemented here (server-enforced at every step):
 *   1. Pick a product — ONLY artworks of Silver/Gold workshops are modelable;
 *      other shops' products are listed but locked with an explanation.
 *   2. Configure the offline generator (template + real dimensions) and copy
 *      the exact python/risheh_3d command / Colab step — zero API cost: the
 *      GLB is produced OFFLINE by the admin, never by a live GPU service.
 *   3. Upload the GLB → server signature+structure validation →
 *      READY_FOR_REVIEW (or FAILED with the report).
 *   4. Preview in the real viewer, then approve → publish (or reject with a
 *      written reason). PUBLISHED models show the 360° button on the product
 *      page; every upload creates a NEW version — published versions are
 *      never overwritten or hard-deleted.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MSymbol } from "@/components/icons";
import { Product3DViewer } from "@/components/3d/Product3DViewer";
import { faDateTime, faNum, faPrice } from "@/lib/fa";
import type { AppData, ArtworkDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";

type Props = { data: AppData; refresh: () => void };

type ModelRow = {
  id: string;
  productId: string;
  product: { id: string; code: string; title: string; slug: string; images: string[]; sellerName: string; sellerPlanId: string | null };
  modelUrl: string | null;
  generationMethod: string;
  productType: string;
  status: string;
  width: number | null;
  height: number | null;
  depth: number | null;
  params: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  adminNotes: string | null;
  rejectionReason: string | null;
  version: number;
  approvedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type Report = {
  valid?: boolean;
  errors?: string[];
  warnings?: string[];
  fileBytes?: number;
  generator?: string | null;
  meshCount?: number;
  primitiveCount?: number;
  vertexCount?: number;
  faceCount?: number;
  materialCount?: number;
  textureCount?: number;
  boundsMin?: [number, number, number] | null;
  boundsMax?: [number, number, number] | null;
};

export const PRODUCT_TYPES: Array<{ id: string; label: string; hint: string }> = [
  { id: "FRAMED_ARTWORK", label: "تابلو و اثر قاب‌شده", hint: "نگارگری، خوشنویسی، مرقع — قاب، پخ، مدالیون" },
  { id: "FLAT_ARTWORK", label: "اثر تخت و پنل", hint: "بوم، پنل فلزی، دیوارکوب تخت" },
  { id: "DECORATIVE_PLATE", label: "بشقاب و ظرف تزئینی", hint: "مینا، سفال دیوارکوب، بشقاب گرد" },
  { id: "TEXTILE", label: "فرش و دستبافته", hint: "قالی، گلیم، ترمه — صفحه نازک با ضخامت واقعی" },
  { id: "POTTERY", label: "سفال و سفال چرخ‌ساز", hint: "گلدان، کوزه، کاسه — لاته (lathe) پروفایل‌محور" },
  { id: "IMPORTED", label: "مدل خارجی (GLB آماده)", hint: "مثل اسکن‌های چندنما یا مدل‌های دستی بلندر" },
];

const STATUS_FA: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "در انتظار فایل", cls: "bg-surface-container text-outline" },
  PROCESSING: { label: "در حال پردازش", cls: "bg-tertiary-fixed/40 text-on-tertiary-fixed-variant" },
  READY_FOR_REVIEW: { label: "آماده بازبینی", cls: "bg-secondary/15 text-secondary" },
  APPROVED: { label: "تاییدشده", cls: "bg-primary/10 text-primary" },
  PUBLISHED: { label: "منتشرشده", cls: "bg-tertiary-fixed-dim text-on-tertiary-fixed-variant" },
  REJECTED: { label: "ردشده", cls: "bg-error-container/60 text-on-error-container" },
  FAILED: { label: "ناموفق", cls: "bg-error-container/60 text-on-error-container" },
};

export function AdminStudio3DSection({ data, refresh }: Props) {
  const { toast } = useToast();
  const artworks = useMemo(() => (data.artworks ?? []).filter((a) => a.status === "PUBLISHED"), [data.artworks]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ArtworkDTO | null>(null);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<ModelRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // generator form
  const [productType, setProductType] = useState("FRAMED_ARTWORK");
  const [generationMethod, setGenerationMethod] = useState("PROCEDURAL");
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const [depth, setDepth] = useState("");
  const [frame, setFrame] = useState("4");
  const [medallion, setMedallion] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const eligible = (a: ArtworkDTO) => a.seller.planId === "gold";
  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return artworks.slice(0, 40);
    return artworks
      .filter((a) => a.title.includes(q) || a.code.includes(q) || (a.seller.shopTitle ?? a.seller.name).includes(q))
      .slice(0, 40);
  }, [artworks, query]);

  const reloadModels = useCallback(async (productId?: string) => {
    setLoadingModels(true);
    try {
      const url = productId ? `/api/admin/3d-models?productId=${encodeURIComponent(productId)}` : "/api/admin/3d-models";
      const res = await fetch(url, { cache: "no-store" });
      const json = await res.json();
      if (json.ok) setModels(json.models as ModelRow[]);
    } finally {
      setLoadingModels(false);
    }
  }, []);

  useEffect(() => {
    if (selected) reloadModels(selected.id);
  }, [selected, reloadModels]);

  const publishedCount = models.filter((m) => m.status === "PUBLISHED").length;

  const cliCommand = useMemo(() => {
    const dims = `--width ${width || 40} --height ${height || 55} --depth ${depth || 3.5}`;
    const extra =
      productType === "FRAMED_ARTWORK"
        ? ` --frame-width ${frame || 4}${medallion ? " --medallion" : ""}`
        : productType === "TEXTILE"
          ? " --thickness 1.4"
          : productType === "DECORATIVE_PLATE"
            ? " --rim-height 2.2"
            : "";
    return `python -m risheh_3d.cli generate \\\n  --image <مسیر عکس اصلی محصول> \\\n  --type ${productType.toLowerCase()} \\\n  ${dims}${extra} \\\n  --out model.glb`;
  }, [productType, width, height, depth, frame, medallion]);

  const upload = async (file: File) => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("productId", selected.id);
      fd.append("productType", productType);
      fd.append("generationMethod", generationMethod);
      if (width) fd.append("width", width);
      if (height) fd.append("height", height);
      if (depth) fd.append("depth", depth);
      fd.append("params", JSON.stringify({ productType, frameWidth: Number(frame) || null, medallion }));
      fd.append("adminNotes", `قالب ${PRODUCT_TYPES.find((t) => t.id === productType)?.label ?? productType}`);

      const res = await fetch("/api/admin/3d-models/upload", { method: "POST", body: fd });
      const json = await res.json();
      const report = json.report as Report | undefined;
      if (json.ok) {
        toast({ title: "مدل بارگذاری شد", description: json.message });
      } else {
        toast({
          title: "اعتبارسنجی رد شد",
          description: `${json.error}${report?.errors?.length ? " — " + report.errors.join(" ") : ""}`,
          variant: "destructive",
        });
      }
      await reloadModels(selected.id);
      refresh();
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const lifecycle = async (m: ModelRow, action: string, rejectionReason?: string) => {
    const res = await fetch(`/api/admin/3d-models/${m.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, rejectionReason }),
    });
    const json = await res.json();
    if (json.ok) {
      toast({ title: "استودیوی سه‌بعدی", description: json.message });
      if (selected) await reloadModels(selected.id);
      refresh();
    } else {
      toast({ title: "عملیات ناموفق", description: json.error, variant: "destructive" });
    }
  };

  const remove = async (m: ModelRow) => {
    const res = await fetch(`/api/admin/3d-models/${m.id}`, { method: "DELETE" });
    const json = await res.json();
    if (json.ok) {
      toast({ title: "حذف شد", description: json.message });
      if (selected) await reloadModels(selected.id);
    } else {
      toast({ title: "حذف ناموفق", description: json.error, variant: "destructive" });
    }
  };

  const selectedModels = models.filter((m) => m.productId === selected?.id);

  return (
    <div className="flex flex-col gap-4">
      {/* Program explainer */}
      <div className="bg-tertiary-fixed/30 border border-tertiary-fixed-dim/60 rounded-2xl p-3.5 flex items-start gap-2 text-[11px] text-on-tertiary-fixed-variant leading-relaxed">
        <MSymbol name="view_in_ar" size={16} className="shrink-0 mt-0.5" />
        <span>
          نمای ۳۶۰ درجه برای همه محصولات ساخته نمی‌شود؛ فقط آثار کارگاه‌های دارای پلن طلایی
          قابل مدل‌سازی هستند. مدل‌ها بدون هزینه API و به‌صورت آفلاین با بسته پایتونی risheh_3d (تریمش)
          تولید می‌شوند؛ سپس اینجا بارگذاری، اعتبارسنجی، بازبینی و انتشار می‌شوند. هیچ مدلی بدون تایید
          مدیریت منتشر نمی‌شود و نسخه منتشرشده هرگز بازنویسی نمی‌شود.
        </span>
      </div>

      {/* Product picker */}
      <section className="bg-surface-container-lowest rounded-2xl elevation-1 p-4">
        <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
          <h2 className="font-headline-sm text-primary font-bold flex items-center gap-2">
            <MSymbol name="category" className="text-secondary" />
            ۱) انتخاب محصول (فقط کارگاه‌های طلایی)
          </h2>
          <div className="relative">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="جستجوی عنوان، کد اثر یا نام کارگاه…"
              className="w-64 rounded-xl border border-outline-variant/60 bg-surface-container-low px-3 py-2 text-xs text-primary focus:outline-none focus:border-secondary"
            />
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 max-h-72 overflow-y-auto pr-1">
          {filtered.map((a) => {
            const ok = eligible(a);
            const isSel = selected?.id === a.id;
            return (
              <button
                key={a.id}
                onClick={() => ok && setSelected(a)}
                disabled={!ok}
                className={cn(
                  "rounded-xl border p-2.5 flex items-center gap-2.5 text-right transition",
                  isSel
                    ? "border-secondary bg-secondary/10 elevation-2"
                    : ok
                      ? "border-outline-variant/50 bg-surface-container-low hover:border-secondary/60"
                      : "border-outline-variant/30 bg-surface-container opacity-60 cursor-not-allowed"
                )}
              >
                <img src={a.images[0] ?? ""} alt="" className="w-11 h-11 rounded-lg object-cover shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="block text-[11px] font-bold text-primary truncate">{a.title}</span>
                  <span className="block text-[10px] text-outline truncate">
                    {a.code} • {a.seller.shopTitle ?? a.seller.name}
                  </span>
                </span>
                {ok ? (
                  <span className="shrink-0 text-[9px] font-black rounded-full px-2 py-0.5 bg-tertiary-fixed/50 text-on-tertiary-fixed-variant">
                    طلایی
                  </span>
                ) : (
                  <MSymbol name="lock" size={15} className="shrink-0 text-outline" />
                )}
              </button>
            );
          })}
          {filtered.length === 0 && (
            <p className="text-xs text-on-surface-variant py-6 text-center col-span-full">محصولی یافت نشد.</p>
          )}
        </div>
      </section>

      {/* Generator + upload */}
      {selected && (
        <section className="bg-surface-container-lowest rounded-2xl elevation-1 p-4">
          <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
            <h2 className="font-headline-sm text-primary font-bold flex items-center gap-2">
              <MSymbol name="package_2" className="text-secondary" />
              ۲) تولید آفلاین و بارگذاری GLB برای «{selected.title}»
            </h2>
            <span className="text-[10px] text-outline">{selected.code} • {selected.seller.shopTitle ?? selected.seller.name}</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Parameters */}
            <div className="flex flex-col gap-2.5">
              <label className="text-[11px] font-bold text-on-surface-variant">
                قالب هندسی (بر اساس نوع اثر)
                <select
                  value={productType}
                  onChange={(e) => setProductType(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-outline-variant/60 bg-surface-container-low px-3 py-2.5 text-xs text-primary focus:outline-none focus:border-secondary"
                >
                  {PRODUCT_TYPES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} — {t.hint}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-3 gap-2">
                <NumField label="عرض (cm)" value={width} onChange={setWidth} placeholder="40" />
                <NumField label="ارتفاع (cm)" value={height} onChange={setHeight} placeholder="55" />
                <NumField label="عمق کل (cm)" value={depth} onChange={setDepth} placeholder="3.5" />
              </div>
              {productType === "FRAMED_ARTWORK" && (
                <div className="grid grid-cols-2 gap-2 items-end">
                  <NumField label="ضخامت قاب (cm)" value={frame} onChange={setFrame} placeholder="4" />
                  <label className="flex items-center gap-2 text-[11px] font-bold text-primary pb-2">
                    <input type="checkbox" checked={medallion} onChange={(e) => setMedallion(e.target.checked)} className="accent-[#186969]" />
                    مدالیون تزئینی مرکزی
                  </label>
                </div>
              )}
              <label className="text-[11px] font-bold text-on-surface-variant flex flex-col gap-1">
                روش تولید
                <select
                  value={generationMethod}
                  onChange={(e) => setGenerationMethod(e.target.value)}
                  className="w-full rounded-xl border border-outline-variant/60 bg-surface-container-low px-3 py-2.5 text-xs text-primary focus:outline-none focus:border-secondary"
                >
                  <option value="PROCEDURAL">PROCEDURAL — تولید با بسته risheh_3d (توصیه‌شده)</option>
                  <option value="IMPORTED">IMPORTED — مدل آماده خارجی (بلندر/اسکن چندنما)</option>
                </select>
              </label>

              {/* Offline command snippet — zero-cost pipeline */}
              <div className="rounded-xl bg-[#07221e] p-3 border border-white/10">
                <p className="text-[10px] font-bold text-brand-lightGold flex items-center gap-1.5 mb-1.5">
                  <MSymbol name="tune" size={13} />
                  فرمان آفلاین تولید (کولب یا سیستم محلی) — بدون هزینه API
                </p>
                <pre className="text-[10px] leading-relaxed text-white/80 whitespace-pre-wrap font-mono" dir="ltr">
                  {cliCommand}
                </pre>
                <button
                  onClick={() => {
                    navigator.clipboard?.writeText(cliCommand.replace(/\\\n\s*/g, " ")).then(
                      () => toast({ title: "فرمان کپی شد", description: "در کولب یا ترمینال خود اجرا کنید." }),
                      () => toast({ title: "کپی ناموفق بود", variant: "destructive" })
                    );
                  }}
                  className="mt-2 rounded-lg bg-white/10 hover:bg-white/20 text-white px-3 py-1.5 text-[10px] font-bold transition"
                >
                  کپی فرمان
                </button>
              </div>
            </div>

            {/* Upload + info */}
            <div className="flex flex-col gap-2.5">
              <label
                className={cn(
                  "flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-6 text-center transition cursor-pointer",
                  busy ? "border-outline-variant/40 opacity-60" : "border-secondary/50 hover:bg-secondary/5"
                )}
              >
                <input
                  ref={fileInput}
                  type="file"
                  accept=".glb,model/gltf-binary"
                  className="hidden"
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) upload(f);
                  }}
                />
                <MSymbol name="cloud_upload" size={30} className="text-secondary" />
                <span className="text-xs font-black text-primary">
                  {busy ? "در حال بارگذاری و اعتبارسنجی…" : "بارگذاری فایل GLB تولیدشده"}
                </span>
                <span className="text-[10px] text-outline leading-relaxed">
                  امضا و ساختار فایل در سرور اعتبارسنجی می‌شود (GLB 2.0، حداکثر ۴۰MB). اگر مدل معتبر باشد
                  نسخه جدید «آماده بازبینی» ثبت می‌شود؛ در غیر این صورت با وضعیت FAILED و گزارش خطا ثبت می‌شود.
                </span>
              </label>
              <div className="text-[10px] text-outline leading-relaxed rounded-xl bg-surface-container p-3">
                <b className="text-primary">پس از بارگذاری:</b> پیش‌نمایش را ببینید، در صورت رضایت «تایید» و سپس
                «انتشار» را بزنید؛ دکمه نمای ۳۶۰ درجه بلافاصله در صفحه محصول فعال می‌شود. نسخه منتشرشده با
                بارگذاری بعدی بازنویسی نمی‌شود — هر فایل یک نسخه جدید است.
              </div>
            </div>
          </div>

          {/* Version history */}
          <div className="mt-4">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold text-primary flex items-center gap-1.5">
                <MSymbol name="history" size={15} className="text-secondary" />
                نسخه‌های مدل این محصول ({faNum(selectedModels.length)})
              </h3>
              {loadingModels && <span className="text-[10px] text-outline">در حال بارگذاری…</span>}
            </div>
            {selectedModels.length === 0 ? (
              <p className="text-[11px] text-on-surface-variant py-4 text-center bg-surface-container rounded-xl">
                هنوز مدلی برای این محصول ثبت نشده است.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {selectedModels.map((m) => {
                  const st = STATUS_FA[m.status] ?? { label: m.status, cls: "bg-surface-container text-outline" };
                  const meta = (m.metadata?.report ?? m.metadata) as Report | undefined;
                  return (
                    <div key={m.id} className="rounded-xl border border-outline-variant/40 bg-surface-container-low p-3">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[11px] font-black text-primary">نسخه {faNum(m.version)}</span>
                          <span className={cn("rounded-full px-2 py-0.5 text-[9px] font-black", st.cls)}>{st.label}</span>
                          <span className="text-[9px] text-outline">{m.generationMethod === "PROCEDURAL" ? "تولیدی" : "وارداتی"}</span>
                          <span className="text-[9px] text-outline">{faDateTime(m.createdAt)}</span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <MiniBtn icon="visibility" label="پیش‌نمایش" onClick={() => setPreviewId(m.id)} />
                          <MiniBtn icon="download" label="GLB" onClick={() => window.open(`/api/3d-models/${m.id}/file?download=1`, "_blank")} />
                          {m.status === "READY_FOR_REVIEW" && (
                            <MiniBtn icon="task_alt" label="تایید" accent onClick={() => lifecycle(m, "approve")} />
                          )}
                          {m.status === "APPROVED" && (
                            <MiniBtn icon="publish" label="انتشار" accent onClick={() => lifecycle(m, "publish")} />
                          )}
                          {m.status === "PUBLISHED" && (
                            <MiniBtn icon="unpublished" label="توقف انتشار" onClick={() => lifecycle(m, "unpublish")} />
                          )}
                          {(m.status === "READY_FOR_REVIEW" || m.status === "APPROVED") && (
                            <MiniBtn
                              icon="thumb_down"
                              label="رد"
                              onClick={() => {
                                setRejecting(m);
                                setRejectReason("");
                              }}
                            />
                          )}
                          {(m.status === "REJECTED" || m.status === "FAILED" || m.status === "PENDING") && (
                            <MiniBtn icon="delete" label="حذف" onClick={() => remove(m)} />
                          )}
                        </div>
                      </div>

                      {meta && (
                        <div className="mt-2 rounded-lg bg-surface-container p-2.5 text-[10px] text-on-surface-variant leading-relaxed">
                          <b className="text-primary">گزارش اعتبارسنجی:</b>{" "}
                          {meta.valid ? (
                            <span className="text-secondary font-bold">معتبر</span>
                          ) : (
                            <span className="text-error font-bold">ناموفق</span>
                          )}{" "}
                          • مش: {faNum(meta.meshCount ?? 0)} • رأس: {faNum(meta.vertexCount ?? 0)} • مثلث:{" "}
                          {faNum(meta.faceCount ?? 0)} • تکسچر: {faNum(meta.textureCount ?? 0)}
                          {meta.generator && <> • سازنده: <span dir="ltr" className="font-mono">{meta.generator}</span></>}
                          {meta.errors && meta.errors.length > 0 && (
                            <div className="mt-1 text-on-error-container">{meta.errors.join(" • ")}</div>
                          )}
                          {meta.warnings && meta.warnings.length > 0 && (
                            <div className="mt-1 text-outline">{meta.warnings.join(" • ")}</div>
                          )}
                        </div>
                      )}

                      {m.rejectionReason && (
                        <p className="mt-1.5 text-[10px] text-on-error-container">
                          دلیل رد: {m.rejectionReason}
                        </p>
                      )}
                      {m.adminNotes && <p className="mt-1 text-[10px] text-outline">یادداشت: {m.adminNotes}</p>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Global registry */}
      {!selected && models.length > 0 && (
        <section className="bg-surface-container-lowest rounded-2xl elevation-1 p-4">
          <h2 className="font-headline-sm text-primary font-bold mb-2 flex items-center gap-2">
            <MSymbol name="inventory_2" className="text-secondary" />
            فهرست کل مدل‌های ثبت‌شده ({faNum(models.length)} نسخه، {faNum(publishedCount)} منتشرشده)
          </h2>
          <div className="flex flex-col gap-1.5">
            {models.slice(0, 12).map((m) => {
              const st = STATUS_FA[m.status] ?? { label: m.status, cls: "bg-surface-container text-outline" };
              return (
                <button
                  key={m.id}
                  onClick={() => {
                    const a = artworks.find((x) => x.id === m.productId);
                    if (a) setSelected(a);
                  }}
                  className="rounded-xl bg-surface-container-low hover:bg-surface-container p-2.5 flex items-center justify-between gap-2 text-right transition"
                >
                  <span className="text-[11px] font-bold text-primary truncate">{m.product.title}</span>
                  <span className="text-[10px] text-outline shrink-0">
                    نسخه {faNum(m.version)} • {m.product.sellerName}
                  </span>
                  <span className={cn("rounded-full px-2 py-0.5 text-[9px] font-black shrink-0", st.cls)}>{st.label}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Admin preview of any version (drafts included) */}
      {previewId && (
        <Product3DViewer
          src={`/api/3d-models/${previewId}/file`}
          title={selected?.title ?? "مدل سه‌بعدی"}
          poster={selected?.images[0]}
          onClose={() => setPreviewId(null)}
        />
      )}

      {/* Reject with written reason */}
      {rejecting && (
        <div className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-surface-container-lowest rounded-2xl elevation-3 p-5 w-full max-w-md flex flex-col gap-3">
            <h3 className="text-sm font-black text-primary flex items-center gap-2">
              <MSymbol name="cancel" size={17} className="text-error" />
              رد نسخه {faNum(rejecting.version)} — «{rejecting.product.title}»
            </h3>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              rows={3}
              placeholder="دلیل رد (نسبت‌ها، تکسچر، پشت‌بند، جهت مدل…)"
              className="rounded-xl border border-outline-variant/60 bg-surface-container-low p-3 text-xs text-primary focus:outline-none focus:border-secondary"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => setRejecting(null)}
                className="rounded-xl bg-surface-container px-4 py-2 text-xs font-bold text-on-surface-variant hover:bg-surface-container-high transition"
              >
                انصراف
              </button>
              <button
                onClick={async () => {
                  if (!rejectReason.trim()) {
                    toast({ title: "ثبت دلیل الزامی است", variant: "destructive" });
                    return;
                  }
                  const target = rejecting;
                  setRejecting(null);
                  await lifecycle(target, "reject", rejectReason.trim());
                }}
                className="rounded-xl bg-error text-on-error px-4 py-2 text-xs font-black hover:brightness-105 transition"
              >
                ثبت رد
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MiniBtn({
  icon,
  label,
  onClick,
  accent,
}: {
  icon: string;
  label: string;
  onClick: () => void;
  accent?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "rounded-lg px-2.5 py-1.5 text-[10px] font-bold flex items-center gap-1 transition",
        accent
          ? "bg-primary text-on-primary hover:bg-primary-container"
          : "bg-surface-container text-on-surface-variant hover:bg-surface-container-high"
      )}
    >
      <MSymbol name={icon} size={13} />
      {label}
    </button>
  );
}

function NumField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="text-[10px] font-bold text-on-surface-variant flex flex-col gap-1">
      {label}
      <input
        value={value}
        placeholder={placeholder}
        inputMode="decimal"
        dir="ltr"
        onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))}
        className="rounded-xl border border-outline-variant/60 bg-surface-container-low px-2.5 py-2 text-[11px] text-primary text-left font-mono focus:outline-none focus:border-secondary"
      />
    </label>
  );
}

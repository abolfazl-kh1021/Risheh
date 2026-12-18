"use client";

import { useEffect, useState } from "react";
import { MSymbol } from "@/components/icons";

type Studio = "IMAGE" | "THREE_D";
type ProviderProtocol = "OPENAI_IMAGES_EDIT" | "CLOUDFLARE_WORKERS_AI" | "PHOTOROOM_IMAGE_EDIT" | "CUSTOM_3D_JSON" | "KNOCKOUT_REPLACE_BG";
type ProviderForm = {
  providerName: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  testPath: string;
  generatePath: string;
  protocol: ProviderProtocol;
};
type SavedState = {
  hasApiKey?: boolean;
  protocol?: ProviderProtocol;
  lastTestAt?: string | null;
  lastTestStatus?: string | null;
  lastTestMessage?: string | null;
};

const DEFAULTS: Record<Studio | "KNOCKOUT", ProviderForm> = {
  IMAGE: {
    providerName: "Photoroom Sandbox",
    baseUrl: "https://image-api.photoroom.com",
    model: "photoroom-image-edit-v2",
    apiKey: "",
    testPath: "/v2/account",
    generatePath: "/v2/edit",
    protocol: "PHOTOROOM_IMAGE_EDIT",
  },
  KNOCKOUT: { providerName: "Knockout", baseUrl: "https://useknockout--api.modal.run", model: "Knockout Background Removal", apiKey: "", testPath: "/health", generatePath: "/replace-bg", protocol: "KNOCKOUT_REPLACE_BG" },
  THREE_D: {
    providerName: "",
    baseUrl: "",
    model: "",
    apiKey: "",
    testPath: "/health",
    generatePath: "/v1/3d/generate",
    protocol: "CUSTOM_3D_JSON",
  },
};

const inputClass = "w-full rounded-xl border border-outline-variant/60 bg-surface-container-low px-3 py-2.5 text-xs text-primary outline-none focus:border-secondary";
const labelClass = "mb-1.5 block text-[11px] font-bold text-on-surface-variant";

export function StudioApiSettings({ studio, title, assets = [], onTestSuccess, onProviderChange }: { studio: Studio; title: string; assets?: Array<{ id: string; status: string }>; onTestSuccess?: () => void; onProviderChange?: (provider: "IMAGE" | "KNOCKOUT") => void }) {
  const [form, setForm] = useState<ProviderForm>(DEFAULTS[studio]);
  const [saved, setSaved] = useState<SavedState>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string; previewUrl?: string } | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/admin/ai-studios/providers?studio=" + studio, { cache: "no-store" })
      .then(async (response) => {
        const json = await response.json();
        if (!response.ok || !json.ok) throw new Error(json.error || "دریافت تنظیمات API ناموفق بود.");
        if (!alive || !json.provider) return;
        const provider = json.provider;
        setForm({
          providerName: provider.providerName || "",
          baseUrl: provider.baseUrl || "",
          model: provider.model || "",
          apiKey: "",
          testPath: provider.testPath || DEFAULTS[studio].testPath,
          generatePath: provider.generatePath || DEFAULTS[studio].generatePath,
          protocol: provider.protocol === "KNOCKOUT_REPLACE_BG" ? "KNOCKOUT_REPLACE_BG" : provider.protocol === "CLOUDFLARE_WORKERS_AI"
            ? "CLOUDFLARE_WORKERS_AI"
            : provider.protocol === "PHOTOROOM_IMAGE_EDIT"
              ? "PHOTOROOM_IMAGE_EDIT"
              : studio === "THREE_D"
                ? "CUSTOM_3D_JSON"
                : "OPENAI_IMAGES_EDIT",
        });
        setSaved({
          hasApiKey: provider.hasApiKey,
          protocol: provider.protocol as ProviderProtocol,
          lastTestAt: provider.lastTestedAt,
          lastTestStatus: provider.lastTestStatus,
          lastTestMessage: provider.lastTestMessage,
        });
      })
      .catch((error) => {
        if (alive) setResult({ ok: false, message: error instanceof Error ? error.message : "خطای دریافت تنظیمات" });
      })
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [studio]);

  const selectKnockoutPreset = async () => {
    setForm({ ...DEFAULTS.KNOCKOUT });
    setSaved({});
    setResult(null);
    onProviderChange?.("KNOCKOUT");
    try {
      const response = await fetch("/api/admin/ai-studios/providers?studio=KNOCKOUT", { cache: "no-store" });
      const json = await response.json();
      if (response.ok && json.ok && json.provider) {
        const p = json.provider;
        setSaved({ hasApiKey: p.hasApiKey, protocol: "KNOCKOUT_REPLACE_BG", lastTestAt: p.lastTestedAt, lastTestStatus: p.lastTestStatus, lastTestMessage: p.lastTestMessage });
      }
    } catch { /* preset remains ready for first-time setup */ }
    setResult({ ok: true, message: "تنظیمات رسمی Knockout به‌صورت خودکار تکمیل شد؛ فقط API Key را وارد و ذخیره کن." });
  };

  const usePhotoroomSandbox = async () => {
    setForm({ ...DEFAULTS.IMAGE });
    onProviderChange?.("IMAGE");
    setResult({ ok: true, message: "تنظیمات Photoroom Sandbox آماده می‌شود…" });
    try {
      const response = await fetch("/api/admin/ai-studios/providers?studio=IMAGE", { cache: "no-store" });
      const json = await response.json();
      if (response.ok && json.ok && json.provider) {
        const p = json.provider;
        setSaved({ hasApiKey: p.hasApiKey, protocol: p.protocol as ProviderProtocol, lastTestAt: p.lastTestedAt, lastTestStatus: p.lastTestStatus, lastTestMessage: p.lastTestMessage });
      } else {
        setSaved({});
      }
      setResult({ ok: true, message: "تنظیمات Photoroom Sandbox آماده شد. کلید API را وارد و ذخیره کن؛ پیشوند sandbox_ خودکار اضافه می‌شود." });
    } catch {
      setSaved({});
      setResult({ ok: false, message: "دریافت وضعیت کلید قبلی Photoroom ممکن نشد؛ برای ذخیره مجدد، کلید را وارد کن." });
    }
  };

  const update = (key: keyof ProviderForm, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
    setResult(null);
  };

  const save = async () => {
    setSaving(true);
    setResult(null);
    try {
      const selectedStudio = form.protocol === "KNOCKOUT_REPLACE_BG" ? "KNOCKOUT" : studio;
      const response = await fetch("/api/admin/ai-studios/providers", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studio: selectedStudio, ...form }),
      });
      const json = await response.json();
      if (!response.ok || !json.ok) throw new Error(json.error || "ذخیره تنظیمات انجام نشد.");
      const savedProtocol: ProviderProtocol =
        json.provider?.protocol === "KNOCKOUT_REPLACE_BG" ? "KNOCKOUT_REPLACE_BG" : json.provider?.protocol === "CLOUDFLARE_WORKERS_AI"
          ? "CLOUDFLARE_WORKERS_AI"
          : json.provider?.protocol === "PHOTOROOM_IMAGE_EDIT"
            ? "PHOTOROOM_IMAGE_EDIT"
            : selectedStudio === "THREE_D"
              ? "CUSTOM_3D_JSON"
              : "OPENAI_IMAGES_EDIT";
      setSaved((current) => ({
        ...current,
        hasApiKey: json.provider?.hasApiKey ?? current.hasApiKey,
        protocol: savedProtocol,
        lastTestStatus: null,
        lastTestMessage: null,
      }));
      setForm((current) => ({
        ...current,
        providerName: json.provider?.providerName || current.providerName,
        model: json.provider?.model || current.model,
        baseUrl: json.provider?.baseUrl || current.baseUrl,
        testPath: json.provider?.testPath || current.testPath,
        generatePath: json.provider?.generatePath || current.generatePath,
        protocol: savedProtocol,
        apiKey: "",
      }));
      onProviderChange?.(selectedStudio === "KNOCKOUT" ? "KNOCKOUT" : "IMAGE");
      setResult({ ok: true, message: "تنظیمات ذخیره شد. کلید API به‌صورت رمزنگاری‌شده نگه‌داری می‌شود." });
    } catch (error) {
      setResult({ ok: false, message: error instanceof Error ? error.message : "ذخیره تنظیمات ناموفق بود." });
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      if (form.protocol === "KNOCKOUT_REPLACE_BG") {
        const queued = assets.find((asset) => asset.status === "QUEUED" || asset.status === "FAILED");
        if (!queued) throw new Error("برای تست واقعی Knockout ابتدا یک تصویر در صف استودیو داشته باش.");
        const processResponse = await fetch("/api/admin/image-studio/assets/" + queued.id + "/process", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ providerStudio: "KNOCKOUT" }) });
        const processJson = await processResponse.json();
        if (!processResponse.ok || !processJson.ok) throw new Error(processJson.error || "پردازش Knockout ناموفق بود.");
        setSaved((current) => ({ ...current, lastTestStatus: "SUCCESS", lastTestMessage: processJson.message }));
        setResult({ ok: true, message: "Knockout تصویر صف‌شده را پردازش کرد و خروجی در بخش پایین برای تأیید یا رد ذخیره شد." });
        onTestSuccess?.();
        return;
      }
      const response = await fetch("/api/admin/ai-studios/providers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studio }),
      });
      const json = await response.json();
      if (!response.ok || !json.ok) throw new Error(json.error || "تست اتصال ناموفق بود.");
      setSaved((current) => ({
        ...current,
        lastTestAt: json.testedAt,
        lastTestStatus: "SUCCESS",
        lastTestMessage: json.message,
      }));
      setResult({
        ok: true,
        message: json.message || "اتصال برقرار است.",
        previewUrl: typeof json.processedUrl === "string" ? json.processedUrl : undefined,
      });
      if (typeof json.processedUrl === "string") onTestSuccess?.();
    } catch (error) {
      setSaved((current) => ({ ...current, lastTestStatus: "FAILED" }));
      setResult({ ok: false, message: error instanceof Error ? error.message : "ارتباط با API برقرار نشد." });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="rounded-2xl border border-outline-variant/50 bg-surface-container-lowest p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-primary">
            <MSymbol name="api" size={18} className="text-secondary" />
            اتصال API هوش مصنوعی — {title}
          </h3>
          <p className="mt-1 text-[10px] leading-5 text-on-surface-variant">
            کلید در پایگاه‌داده رمزنگاری می‌شود و هرگز به مرورگر بازگردانده نمی‌شود. برای تغییر سرویس، آدرس و کلید جدید را ذخیره و دوباره تست کنید.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {studio === "IMAGE" && (
            <>
            <button type="button" onClick={usePhotoroomSandbox} className="rounded-full border border-secondary/40 bg-secondary/5 px-3 py-1.5 text-[10px] font-bold text-secondary hover:bg-secondary/10">
              استفاده از Photoroom Sandbox
            </button>
            <button type="button" onClick={() => void selectKnockoutPreset()} className="rounded-full border border-secondary/40 bg-secondary/5 px-3 py-1.5 text-[10px] font-bold text-secondary hover:bg-secondary/10">استفاده از Knockout</button>
            </>
          )}
          <span className={"rounded-full px-2.5 py-1 text-[10px] font-bold " + (saved.hasApiKey && saved.protocol === form.protocol ? "bg-secondary/10 text-secondary" : "bg-tertiary-fixed text-on-tertiary-fixed")}>
            {saved.hasApiKey && saved.protocol === form.protocol ? "کلید ذخیره شده" : "API تنظیم نشده"}
          </span>
        </div>
      </div>

      {loading ? (
        <p className="py-5 text-center text-xs text-outline">در حال دریافت تنظیمات…</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {form.protocol !== "KNOCKOUT_REPLACE_BG" && (
            <>
              <label>
                <span className={labelClass}>نام سرویس‌دهنده</span>
                <input className={inputClass} value={form.providerName} onChange={(e) => update("providerName", e.target.value)} placeholder="مثلاً OpenAI-compatible provider" />
              </label>
              <label>
                <span className={labelClass}>نام مدل</span>
                <input className={inputClass} value={form.model} onChange={(e) => update("model", e.target.value)} placeholder={studio === "IMAGE" ? "نام مدل تولید / ویرایش تصویر" : "نام مدل تولید سه‌بعدی"} />
              </label>
              <label className="md:col-span-2">
                <span className={labelClass}>آدرس پایه API (HTTPS)</span>
                <input dir="ltr" className={inputClass + " text-left"} value={form.baseUrl} onChange={(e) => update("baseUrl", e.target.value)} placeholder="https://api.example.com" />
              </label>
            </>
          )}
          <label className="md:col-span-2">
            <span className={labelClass}>API Key</span>
            <input dir="ltr" type="password" autoComplete="new-password" className={inputClass + " text-left"} value={form.apiKey} onChange={(e) => update("apiKey", e.target.value)} placeholder={form.protocol === "PHOTOROOM_IMAGE_EDIT"
              ? "کلید API از داشبورد Photoroom؛ پیشوند sandbox_ خودکار اضافه می‌شود"
              : saved.hasApiKey && saved.protocol === form.protocol
                ? "برای حفظ کلید فعلی خالی بگذارید؛ برای تعویض کلید جدید وارد کنید"
                : "فقط کلید API سرویس را وارد کنید؛ Bearer را ننویسید"} />
          </label>
          {form.protocol !== "KNOCKOUT_REPLACE_BG" && (
            <>
              <label>
                <span className={labelClass}>مسیر تست اتصال (GET)</span>
                <input dir="ltr" className={inputClass + " text-left"} value={form.testPath} onChange={(e) => update("testPath", e.target.value)} placeholder="/v1/models" />
              </label>
              <label>
                <span className={labelClass}>مسیر تولید خروجی (POST)</span>
                <input dir="ltr" className={inputClass + " text-left"} value={form.generatePath} onChange={(e) => update("generatePath", e.target.value)} placeholder={studio === "IMAGE" ? "/v1/images/edits" : "/v1/3d/generate"} />
              </label>
            </>
          )}
          <div className="md:col-span-2 rounded-xl bg-surface-container-low px-3 py-2.5 text-[10px] leading-5 text-on-surface-variant">
            {form.protocol === "KNOCKOUT_REPLACE_BG"
              ? "Knockout: آدرس رسمی و مسیر /replace-bg به‌صورت خودکار تنظیم می‌شوند. تصویر با پس‌زمینه سفید (#FFFFFF) و فرمت PNG پردازش می‌شود."
              : studio === "IMAGE"
                ? (form.protocol === "PHOTOROOM_IMAGE_EDIT" || /image-api\.photoroom\.com/i.test(form.baseUrl)
                    ? "Photoroom Image Editing API v2: آدرس و مسیرها هنگام ذخیره خودکار تنظیم می‌شوند. کلید در سمت سرور با پیشوند sandbox_ استفاده می‌شود؛ Sandbox تا ۱۰۰۰ درخواست ماهانه و حداکثر ۱۰۰ درخواست روزانه رایگان دارد و روی خروجی واترمارک می‌گذارد. دکمه تست، یک تصویر صف‌شده را واقعاً با Photoroom ویرایش می‌کند؛ همان خروجی برای بازبینی ذخیره خواهد شد."
                    : form.protocol === "CLOUDFLARE_WORKERS_AI" || /api\.cloudflare\.com/i.test(form.baseUrl)
                      ? "Cloudflare Workers AI: آدرس پایه Account یا URL کامل اجرای مدل را وارد کنید؛ هنگام ذخیره، آدرس و مسیرها خودکار استاندارد می‌شوند."
                      : "قرارداد تصویر: API باید OpenAI Images Edit-compatible باشد.")
                : "قرارداد سه‌بعدی: API باید درخواست JSON تولید GLB را بپذیرد."}
          </div>
          <div className="md:col-span-2 flex flex-wrap items-center gap-2">
            <button type="button" disabled={saving || !form.baseUrl.trim() || !form.model.trim() || !form.generatePath.trim() || ((!saved.hasApiKey || saved.protocol !== form.protocol) && !form.apiKey.trim())} onClick={() => void save()} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-on-primary hover:bg-primary-container disabled:opacity-50">
              <MSymbol name="save" size={16} />
              {saving ? "در حال ذخیره…" : "ذخیره تنظیمات API"}
            </button>
            <button type="button" disabled={testing || !saved.hasApiKey || saved.protocol !== form.protocol || !form.baseUrl.trim()} onClick={() => void test()} className="inline-flex items-center gap-2 rounded-xl border border-secondary/40 bg-secondary/5 px-4 py-2.5 text-xs font-bold text-secondary hover:bg-secondary/10 disabled:opacity-50">
              <MSymbol name="wifi_tethering" size={16} />
              {testing ? "در حال پردازش عکس آزمایشی…" : form.protocol === "PHOTOROOM_IMAGE_EDIT" || form.protocol === "KNOCKOUT_REPLACE_BG" ? "تست واقعی API با یک عکس صف‌شده" : "تست اتصال API"}
            </button>
            {saved.lastTestStatus && (
              <span className={"text-[10px] font-bold " + (saved.lastTestStatus === "SUCCESS" ? "text-secondary" : "text-error")}>
                آخرین تست: {saved.lastTestStatus === "SUCCESS" ? "موفق" : "ناموفق"}
              </span>
            )}
          </div>
          {result && (
            <div className="md:col-span-2 space-y-3">
              <p role="status" className={"rounded-xl px-3 py-2.5 text-xs leading-5 " + (result.ok ? "bg-secondary/10 text-secondary" : "bg-error-container/60 text-on-error-container")}>
                {result.message}
              </p>
              {result.previewUrl && (
                <div className="rounded-xl border border-secondary/30 bg-surface-container-low p-3">
                  <p className="mb-2 text-xs font-bold text-primary">خروجی واقعی تست Photoroom</p>
                  <img
                    src={result.previewUrl}
                    alt="خروجی آزمایشی Photoroom"
                    className="mx-auto max-h-[420px] w-auto max-w-full rounded-lg object-contain"
                  />
                  <p className="mt-2 text-[10px] text-outline">این خروجی هم‌زمان در صف استودیوی تصاویر هوشمند، آماده بازبینی مدیر است.</p>
                </div>
              )}
            </div>
          )}
          {saved.lastTestMessage && !result && (
            <p className="md:col-span-2 text-[10px] text-outline">نتیجه تست قبلی: {saved.lastTestMessage}</p>
          )}
        </div>
      )}
    </section>
  );
}

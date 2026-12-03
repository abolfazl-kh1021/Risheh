"use client";

/**
 * Admin — «پلن‌ها و حق عضویت‌ها» section.
 *
 * Plans are a SELLER-ONLY product: workshops buy/upgrade from their own
 * dashboard, while the admin owns the ladder itself — every field including
 * the per-plan feature list is editable here. Purchases (demo gateway) are
 * listed below for finance traceability.
 */

import { useMemo, useState } from "react";
import { MSymbol } from "@/components/icons";
import { faDateTime, faNum, faPrice } from "@/lib/fa";
import { updatePlanAction } from "@/lib/actions/plans";
import type { AppData, PlanDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";

type Props = { data: AppData; refresh: () => void };

type FormState = {
  title: string;
  tag: string;
  price: string;
  unit: string;
  artworks: string;
  support: string;
  discount: string;
  featuresText: string; // one feature per line
  highlight: boolean;
  order: string;
};

function toForm(p: PlanDTO): FormState {
  return {
    title: p.title,
    tag: p.tag ?? "",
    price: String(p.price),
    unit: p.unit,
    artworks: p.artworks,
    support: p.support,
    discount: p.discount,
    featuresText: p.features.join("\n"),
    highlight: p.highlight,
    order: String(p.order),
  };
}

export function AdminPlansSection({ data, refresh }: Props) {
  const { toast } = useToast();
  const plans = data.admin?.plans ?? [];
  const purchases = data.admin?.planPurchases ?? [];
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [busy, setBusy] = useState(false);

  const purchaseTotal = useMemo(
    () => purchases.filter((p) => p.status === "ACTIVE").reduce((s, p) => s + p.amount, 0),
    [purchases]
  );

  const startEdit = (p: PlanDTO) => {
    setEditing(p.id);
    setForm(toForm(p));
  };

  const save = async (p: PlanDTO) => {
    if (!form || busy) return;
    const price = Number(form.price.replace(/[^\d]/g, ""));
    const order = Number(form.order.replace(/[^\d]/g, ""));
    if (!form.title.trim() || Number.isNaN(price)) {
      toast({ title: "خطا", description: "عنوان پلن و قیمت عددی الزامی است.", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      const res = await updatePlanAction({
        planId: p.id,
        title: form.title.trim(),
        tag: form.tag.trim() || null,
        price,
        unit: form.unit.trim() || p.unit,
        artworks: form.artworks.trim() || p.artworks,
        support: form.support.trim() || p.support,
        discount: form.discount.trim(),
        features: form.featuresText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        highlight: form.highlight,
        order: Number.isNaN(order) ? p.order : order,
      });
      if (res.ok) {
        toast({ title: "پلن ذخیره شد", description: res.message });
        setEditing(null);
        setForm(null);
        refresh();
      } else {
        toast({ title: "خطا", description: res.error, variant: "destructive" });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Seller-only explainer */}
      <div className="bg-secondary-container/40 border border-secondary/30 rounded-2xl p-3.5 flex items-start gap-2 text-[11px] text-primary leading-relaxed">
        <MSymbol name="info" size={16} className="text-secondary shrink-0 mt-0.5" />
        <span>
          پلن‌های عضویت فقط برای کارگاه‌ها و فروشندگان است و خریداران به آن دسترسی ندارند؛ استادکاران
          پلن‌ها را داخل داشبورد خودشان می‌بینند و هر کدام را بخواهند مستقیم خریداری می‌کنند. از این
          بخش می‌توانید عنوان، قیمت، ترتیب و ویژگی‌های هر پلن را ویرایش کنید. ترتیب نمایش از رایگان (۰)
          تا طلایی (۳) است. یادآوری: «پست رایگان بیمه‌شده» هدیه یک‌باره برای نخستین خریدِ خریدار است و
          ویژگی هیچ پلنی نیست.
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {plans.map((p) => {
          const isEditing = editing === p.id;
          return (
            <div
              key={p.id}
              className={cn(
                "bg-surface-container-lowest rounded-2xl elevation-1 p-4 flex flex-col gap-2 border-2",
                p.highlight ? "border-tertiary-fixed-dim" : "border-transparent"
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-full bg-primary/10 text-primary text-[11px] font-black flex items-center justify-center shrink-0">
                    {faNum(p.order)}
                  </span>
                  <h3 className="font-headline-sm text-primary font-bold truncate">{p.title}</h3>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {p.tag && (
                    <span className="text-[10px] font-bold bg-tertiary-fixed/60 text-on-tertiary-fixed-variant rounded-full px-2.5 py-1">
                      {p.tag}
                    </span>
                  )}
                  <button
                    onClick={() => (isEditing ? (setEditing(null), setForm(null)) : startEdit(p))}
                    className="rounded-lg bg-secondary/10 hover:bg-secondary/20 text-secondary px-3 py-1.5 text-[11px] font-bold flex items-center gap-1 transition"
                  >
                    <MSymbol name={isEditing ? "close" : "edit"} size={14} />
                    {isEditing ? "انصراف" : "ویرایش"}
                  </button>
                </div>
              </div>

              {!isEditing && (
                <>
                  <div className="flex items-baseline gap-1">
                    <span className="text-headline-md font-black text-primary">
                      {p.price === 0 ? "رایگان" : faPrice(p.price)}
                    </span>
                    <span className="text-[11px] text-outline">
                      {p.price === 0 ? "تومان" : `تومان / ${p.unit.replace("تومان /", "").trim()}`}
                    </span>
                  </div>
                  <ul className="text-[11px] text-on-surface-variant flex flex-col gap-1">
                    {p.features.map((f) => (
                      <li key={f} className="flex items-start gap-1.5">
                        <MSymbol
                          name={f.includes("سه‌بعدی") ? "view_in_ar" : "check_circle"}
                          size={13}
                          className={cn("shrink-0 mt-0.5", f.includes("سه‌بعدی") ? "text-tertiary-fixed-dim" : "text-secondary")}
                        />
                        {f}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-auto pt-2 border-t border-outline-variant/30 text-[10px] text-outline flex justify-between">
                    <span>{p.artworks}</span>
                    <span>{p.support}</span>
                  </div>
                </>
              )}

              {isEditing && form && (
                <div className="flex flex-col gap-2 pt-1">
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="عنوان" value={form.title} onChange={(v) => setForm({ ...form, title: v })} />
                    <Field label="برچسب" value={form.tag} onChange={(v) => setForm({ ...form, tag: v })} />
                    <Field label="قیمت (تومان)" value={form.price} onChange={(v) => setForm({ ...form, price: v })} ltr />
                    <Field label="واحد" value={form.unit} onChange={(v) => setForm({ ...form, unit: v })} />
                    <Field label="محدودیت آثار" value={form.artworks} onChange={(v) => setForm({ ...form, artworks: v })} />
                    <Field label="پشتیبانی" value={form.support} onChange={(v) => setForm({ ...form, support: v })} />
                    <Field label="تخفیف" value={form.discount} onChange={(v) => setForm({ ...form, discount: v })} />
                    <Field label="ترتیب (۰=رایگان … ۳=طلایی)" value={form.order} onChange={(v) => setForm({ ...form, order: v })} ltr />
                  </div>
                  <label className="text-[11px] font-bold text-on-surface-variant flex flex-col gap-1">
                    ویژگی‌های پلن (هر خط یک ویژگی — حداکثر ۱۲)
                  </label>
                  <textarea
                    value={form.featuresText}
                    onChange={(e) => setForm({ ...form, featuresText: e.target.value })}
                    rows={Math.max(4, form.featuresText.split("\n").length + 1)}
                    className="w-full rounded-xl border border-outline-variant/60 bg-surface-container-low p-2.5 text-[11px] leading-relaxed text-primary focus:outline-none focus:border-secondary"
                  />
                  <label className="flex items-center gap-2 text-[11px] font-bold text-primary">
                    <input
                      type="checkbox"
                      checked={form.highlight}
                      onChange={(e) => setForm({ ...form, highlight: e.target.checked })}
                      className="accent-[#186969]"
                    />
                    نمایش ویژه (حاشیه طلایی)
                  </label>
                  <button
                    onClick={() => save(p)}
                    disabled={busy}
                    className="mt-1 rounded-xl bg-primary text-on-primary py-2.5 text-xs font-black hover:bg-primary-container transition disabled:opacity-60 flex items-center justify-center gap-2"
                  >
                    <MSymbol name="done_all" size={15} />
                    {busy ? "در حال ذخیره…" : "ذخیره تغییرات پلن"}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Purchase history (demo gateway) */}
      <section className="bg-surface-container-lowest rounded-2xl elevation-1 p-4">
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <h2 className="font-headline-sm text-primary font-bold flex items-center gap-2">
            <MSymbol name="receipt_long" className="text-secondary" />
            خریدهای پلن فروشندگان (درگاه نمایشی)
          </h2>
          <span className="text-[11px] font-black text-secondary bg-secondary/10 rounded-full px-3 py-1.5">
            مجموع فعال: {faPrice(purchaseTotal)} تومان
          </span>
        </div>
        {purchases.length === 0 ? (
          <p className="text-xs text-on-surface-variant py-4 text-center">هنوز خریدی ثبت نشده است.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[640px]">
              <thead>
                <tr className="text-outline border-b border-outline-variant/40">
                  <th className="py-2 text-right font-medium">کارگاه</th>
                  <th className="py-2 text-right font-medium">پلن</th>
                  <th className="py-2 text-left font-medium">مبلغ</th>
                  <th className="py-2 text-right font-medium">شماره پیگیری</th>
                  <th className="py-2 text-right font-medium">تاریخ</th>
                  <th className="py-2 text-right font-medium">وضعیت</th>
                </tr>
              </thead>
              <tbody>
                {purchases.map((pp) => {
                  const plan = plans.find((p) => p.id === pp.planId);
                  return (
                    <tr key={pp.id} className="border-b border-outline-variant/30 last:border-0">
                      <td className="py-2.5 text-primary font-bold">{pp.sellerName ?? "—"}</td>
                      <td className="py-2.5 text-on-surface-variant">{plan?.title ?? pp.planId}</td>
                      <td className="py-2.5 text-left font-black text-on-tertiary-container" dir="ltr">
                        {faPrice(pp.amount)} ت
                      </td>
                      <td className="py-2.5 text-outline font-mono text-[10px]" dir="ltr">
                        {pp.reference ?? "—"}
                      </td>
                      <td className="py-2.5 text-outline">{pp.paidAt ? faDateTime(pp.paidAt) : "—"}</td>
                      <td className="py-2.5">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-black",
                            pp.status === "ACTIVE" ? "bg-secondary/10 text-secondary" : "bg-surface-container text-outline"
                          )}
                        >
                          {pp.status === "ACTIVE" ? "فعال" : pp.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  ltr,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  ltr?: boolean;
}) {
  return (
    <label className="text-[11px] font-bold text-on-surface-variant flex flex-col gap-1">
      {label}
      <input
        value={value}
        dir={ltr ? "ltr" : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "rounded-xl border border-outline-variant/60 bg-surface-container-low px-2.5 py-2 text-[11px] text-primary focus:outline-none focus:border-secondary",
          ltr && "text-left font-mono"
        )}
      />
    </label>
  );
}

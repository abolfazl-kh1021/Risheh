"use client";
import { useState } from "react";
import { MSymbol } from "@/components/icons";
import { useToast } from "@/hooks/use-toast";
import type { OrderDTO } from "@/lib/types";
import { faDateTime } from "@/lib/fa";

type Props = { order: OrderDTO; enabled: boolean; onSubmitted: () => void };
const ISSUE_LABELS: Record<string, string> = {
  INCOMPLETE: "کالا یا بخشی از آن ناقص است",
  DAMAGED: "کالا آسیب‌دیده به دستم رسیده",
  WRONG_ITEM: "کالای اشتباهی ارسال شده است",
  OTHER: "سایر مشکلات",
};
const STATUS_LABELS: Record<string, string> = {
  OPEN: "در انتظار بررسی مدیریت",
  CONTACTING: "مدیریت در حال پیگیری است و با شما تماس می‌گیرد",
  RESOLVED: "رسیدگی به اعتراض تکمیل شده است",
};

export function DeliveryDisputePanel({ order, enabled, onSubmitted }: Props) {
  const { toast } = useToast();
  const [name, setName] = useState(order.buyerName);
  const [phone, setPhone] = useState(order.buyerPhone);
  const [issueType, setIssueType] = useState("INCOMPLETE");
  const [description, setDescription] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  if (!enabled || order.status !== "DELIVERED") return null;

  const deliveredAt = order.deliveredAt ? new Date(order.deliveredAt) : null;
  const elapsed = deliveredAt ? Date.now() - deliveredAt.getTime() : Number.POSITIVE_INFINITY;
  const eligible = Boolean(deliveredAt && elapsed >= 0 && elapsed <= 48 * 60 * 60 * 1000);

  if (order.deliveryDispute) {
    const dispute = order.deliveryDispute;
    return (
      <div className="mt-3 rounded-xl border border-secondary/30 bg-secondary/5 p-3">
        <div className="flex items-center gap-2 text-xs font-bold text-primary"><MSymbol name="support_agent" size={17} className="text-secondary" /> وضعیت اعتراض ثبت‌شده</div>
        <p className="mt-1 text-[11px] font-bold text-secondary">{STATUS_LABELS[dispute.status] ?? "پرونده در حال بررسی است"}</p>
        <p className="mt-1 text-[11px] leading-6 text-on-surface-variant">موضوع: {ISSUE_LABELS[dispute.issueType] ?? dispute.issueType}</p>
        <p className="text-[10px] text-outline">ثبت‌شده در {faDateTime(dispute.createdAt)}</p>
        {dispute.adminNote && <p className="mt-2 text-[11px] leading-6 text-primary">یادداشت مدیریت: {dispute.adminNote}</p>}
      </div>
    );
  }
  if (!deliveredAt) return <div className="mt-3 rounded-xl border border-outline-variant/50 bg-surface-container-low p-3 text-[11px] leading-6 text-on-surface-variant">
    <MSymbol name="info" size={15} className="ml-1 inline text-secondary" />
    زمان دقیق تحویل برای این سفارش قدیمی ثبت نشده است؛ برای پیگیری با پشتیبانی ریشه تماس بگیرید.
  </div>;
  if (!eligible) return <div className="mt-3 rounded-xl bg-surface-container-low p-3 text-[11px] text-outline">مهلت ۴۸ ساعته ثبت اعتراض برای این سفارش به پایان رسیده است.</div>;

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!image) {
      toast({ title: "تصویر کالا لازم است", description: "برای بررسی اعتراض، یک عکس از کالای دریافت‌شده انتخاب کنید.", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      const payload = new FormData();
      payload.append("name", name);
      payload.append("phone", phone);
      payload.append("issueType", issueType);
      payload.append("description", description);
      payload.append("image", image);
      const response = await fetch("/api/orders/" + encodeURIComponent(order.id) + "/dispute", { method: "POST", body: payload });
      const result = await response.json() as { ok?: boolean; message?: string; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "ثبت اعتراض ناموفق بود.");
      toast({ title: "اعتراض ثبت شد", description: result.message || "مدیریت ریشه درخواست را بررسی می‌کند و با شما تماس می‌گیرد." });
      onSubmitted();
    } catch (error) {
      toast({ title: "ثبت اعتراض ناموفق بود", description: error instanceof Error ? error.message : "خطای نامشخص", variant: "destructive" });
    } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="mt-3 rounded-2xl border border-tertiary-fixed-dim/60 bg-tertiary-fixed/15 p-3 sm:p-4">
      <div className="flex items-start gap-2">
        <MSymbol name="report_problem" size={19} className="mt-0.5 text-on-tertiary-fixed-variant" />
        <div>
          <p className="text-xs font-black text-primary">ثبت اعتراض پس از دریافت کالا</p>
          <p className="mt-1 text-[10px] leading-5 text-on-surface-variant">تا ۴۸ ساعت پس از زمان ثبت تحویل فرصت دارید مشکل را همراه عکس برای مدیریت ریشه بفرستید.</p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
        <label className="text-[11px] font-bold text-on-surface-variant">نام و نام خانوادگی
          <input required minLength={2} maxLength={60} value={name} onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full rounded-xl border border-outline-variant/60 bg-surface-container-lowest px-3 py-2.5 text-xs text-primary outline-none focus:border-secondary" />
        </label>
        <label className="text-[11px] font-bold text-on-surface-variant">شماره تماس
          <input required inputMode="tel" dir="ltr" maxLength={11} value={phone} onChange={(e) => setPhone(e.target.value)}
            className="mt-1 w-full rounded-xl border border-outline-variant/60 bg-surface-container-lowest px-3 py-2.5 text-xs text-primary outline-none focus:border-secondary" />
        </label>
        <label className="text-[11px] font-bold text-on-surface-variant sm:col-span-2">نوع مشکل
          <select value={issueType} onChange={(e) => setIssueType(e.target.value)}
            className="mt-1 w-full rounded-xl border border-outline-variant/60 bg-surface-container-lowest px-3 py-2.5 text-xs text-primary outline-none focus:border-secondary">
            <option value="INCOMPLETE">کالا یا بخشی از آن ناقص است</option>
            <option value="DAMAGED">کالا آسیب‌دیده به دستم رسیده</option>
            <option value="WRONG_ITEM">کالای اشتباهی ارسال شده است</option>
            <option value="OTHER">سایر مشکلات</option>
          </select>
        </label>
        <label className="text-[11px] font-bold text-on-surface-variant sm:col-span-2">توضیحات مشکل
          <textarea required minLength={10} maxLength={1500} rows={3} value={description} onChange={(e) => setDescription(e.target.value)}
            placeholder="مشکل کالا را با جزئیات توضیح دهید..."
            className="mt-1 w-full resize-y rounded-xl border border-outline-variant/60 bg-surface-container-lowest px-3 py-2.5 text-xs leading-6 text-primary outline-none focus:border-secondary" />
        </label>
        <label className="text-[11px] font-bold text-on-surface-variant sm:col-span-2">عکس کالای دریافت‌شده (اجباری)
          <input required type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setImage(e.target.files?.[0] ?? null)}
            className="mt-1 block w-full rounded-xl border border-outline-variant/60 bg-surface-container-lowest px-3 py-2 text-xs text-primary file:ml-2 file:rounded-lg file:border-0 file:bg-primary file:px-3 file:py-2 file:text-[11px] file:font-bold file:text-on-primary" />
          <span className="mt-1 block text-[10px] font-normal text-outline">JPG، PNG یا WebP؛ حداکثر ۸ مگابایت. تصویر به‌صورت خصوصی برای مدیریت ارسال می‌شود.</span>
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[10px] text-outline">مدیریت ریشه پس از بررسی برای هماهنگی با شما تماس می‌گیرد.</span>
        <button type="submit" disabled={busy || !image || description.trim().length < 10}
          className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-on-primary transition hover:bg-primary-container disabled:opacity-50">
          <MSymbol name="send" size={15} />{busy ? "در حال ارسال..." : "ارسال اعتراض برای مدیریت"}
        </button>
      </div>
    </form>
  );
}

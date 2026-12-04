"use client";
import { useState } from "react";
import { MSymbol } from "@/components/icons";
import { useToast } from "@/hooks/use-toast";
import { faDateTime } from "@/lib/fa";
import { updateDeliveryDisputeAction } from "@/lib/actions/admin";
import type { AdminDeliveryDisputeDTO } from "@/lib/types";

type Props = { items: AdminDeliveryDisputeDTO[]; refresh: () => void };
const ISSUE_LABELS: Record<string, string> = {
  INCOMPLETE: "کالا یا بخشی از آن ناقص است",
  DAMAGED: "کالا آسیب‌دیده به دست مشتری رسیده",
  WRONG_ITEM: "کالای اشتباهی ارسال شده است",
  OTHER: "سایر مشکلات",
};
const STATUS: Record<string, { label: string; className: string }> = {
  OPEN: { label: "جدید؛ در انتظار بررسی", className: "bg-tertiary-fixed text-on-tertiary-fixed-variant" },
  CONTACTING: { label: "در حال پیگیری و تماس", className: "bg-primary-fixed text-on-primary-fixed-variant" },
  RESOLVED: { label: "حل‌شده", className: "bg-secondary/15 text-secondary" },
};

export function AdminDeliveryDisputesSection({ items, refresh }: Props) {
  const { toast } = useToast();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const update = async (id: string, status: "CONTACTING" | "RESOLVED") => {
    setBusyId(id);
    const result = await updateDeliveryDisputeAction({ disputeId: id, status, adminNote: notes[id] ?? "" });
    setBusyId(null);
    if (result.ok) {
      toast({ title: "پرونده اعتراض", description: result.message });
      refresh();
    } else toast({ title: "عملیات ناموفق", description: result.error, variant: "destructive" });
  };
  const pending = items.filter((item) => item.status !== "RESOLVED");
  return (
    <section className="rounded-2xl bg-surface-container-lowest p-4 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-headline-sm font-bold text-primary"><MSymbol name="report_problem" className="text-secondary" />اعتراض‌های پس از تحویل کالا</h2>
          <p className="mt-1 text-[11px] text-on-surface-variant">هر پرونده شامل اطلاعات تماس مشتری، توضیحات و عکس خصوصی کالای دریافت‌شده است.</p>
        </div>
        <span className="rounded-full bg-tertiary-fixed px-3 py-1.5 text-[11px] font-bold text-on-tertiary-fixed-variant">{pending.length} پرونده باز</span>
      </div>
      {items.length === 0 ? <div className="py-10 text-center text-xs text-outline">هنوز اعتراضی پس از تحویل ثبت نشده است.</div> : (
        <div className="flex flex-col gap-3">
          {items.map((item) => {
            const status = STATUS[item.status] ?? STATUS.OPEN;
            return (
              <article key={item.id} className="rounded-2xl border border-outline-variant/40 bg-surface-container-low p-3 sm:p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-black text-primary">سفارش {item.orderNumber}</p>
                    <p className="mt-1 text-[11px] font-bold text-on-surface-variant">{item.buyerName} — <span dir="ltr">{item.buyerPhone}</span></p>
                    <p className="mt-1 text-[10px] text-outline">{faDateTime(item.createdAt)}</p>
                  </div>
                  <span className={"rounded-full px-3 py-1.5 text-[10px] font-bold " + status.className}>{status.label}</span>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_220px]">
                  <div>
                    <p className="text-[11px] font-bold text-secondary">{ISSUE_LABELS[item.issueType] ?? item.issueType}</p>
                    <p className="mt-1 whitespace-pre-wrap text-[11px] leading-6 text-on-surface-variant">{item.description}</p>
                    {item.adminNote && <p className="mt-2 rounded-xl bg-surface-container-lowest p-2 text-[11px] text-primary">یادداشت مدیریت: {item.adminNote}</p>}
                    {item.status !== "RESOLVED" && <label className="mt-3 block text-[10px] font-bold text-on-surface-variant">یادداشت داخلی / نتیجه تماس
                      <textarea value={notes[item.id] ?? item.adminNote ?? ""} onChange={(e) => setNotes((current) => ({ ...current, [item.id]: e.target.value }))}
                        rows={2} maxLength={800}
                        className="mt-1 w-full rounded-xl border border-outline-variant/60 bg-surface-container-lowest p-2.5 text-xs font-normal text-primary outline-none focus:border-secondary" />
                    </label>}
                  </div>
                  <div className="flex flex-col gap-2">
                    {item.imageUrl ? (
                      <a href={item.imageUrl} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border border-outline-variant/50 bg-surface-container-lowest">
                        <img src={item.imageUrl} alt="عکس کالای مورد اعتراض" className="aspect-[4/3] w-full object-contain" />
                        <span className="block p-2 text-center text-[10px] font-bold text-secondary">مشاهده تصویر کامل</span>
                      </a>
                    ) : <div className="flex aspect-[4/3] items-center justify-center rounded-xl bg-surface-container-lowest text-[10px] text-outline">تصویر در دسترس نیست</div>}
                    <a href={"tel:" + item.buyerPhone} className="flex items-center justify-center gap-1.5 rounded-xl border border-secondary/40 bg-surface-container-lowest px-3 py-2 text-[11px] font-bold text-secondary"><MSymbol name="call" size={15} /> تماس با مشتری</a>
                  </div>
                </div>
                {item.status !== "RESOLVED" && <div className="mt-3 flex flex-wrap justify-end gap-2 border-t border-outline-variant/40 pt-3">
                  {item.status === "OPEN" && <button disabled={busyId === item.id} onClick={() => void update(item.id, "CONTACTING")}
                    className="rounded-xl bg-primary px-3.5 py-2 text-[11px] font-bold text-on-primary transition hover:bg-primary-container disabled:opacity-50">ثبت شروع تماس با مشتری</button>}
                  <button disabled={busyId === item.id} onClick={() => void update(item.id, "RESOLVED")}
                    className="rounded-xl bg-secondary px-3.5 py-2 text-[11px] font-bold text-white transition hover:bg-primary disabled:opacity-50">ثبت حل مشکل</button>
                </div>}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

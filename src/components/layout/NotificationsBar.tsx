"use client";

import { useState } from "react";
import { MSymbol } from "@/components/icons";
import { faDateTime, faNum } from "@/lib/fa";
import {
  deleteNotificationAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from "@/lib/actions/notifications";
import type { NotificationDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";

/**
 * Site-events feed — rendered at the top of the admin panel and the artisan
 * dashboard. Lists every event of the site for that role with per-item
 * «mark as read» and «delete» buttons, plus a bulk «read all» action.
 * Colors follow the Risheh palette (teal/gold on warm cream surfaces).
 */
export function NotificationsBar({
  notifications,
  refresh,
  title = "اعلان‌های سامانه",
}: {
  notifications: NotificationDTO[];
  refresh: () => void;
  title?: string;
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const unread = notifications.filter((n) => !n.read).length;

  const run = async (id: string, fn: (id: string) => Promise<{ ok: boolean; message?: string; error?: string }>) => {
    setBusyId(id);
    const res = await fn(id);
    setBusyId(null);
    if (res.ok) {
      refresh();
    } else {
      toast({ title: "اعلان‌ها", description: res.error ?? "عملیات ناموفق بود.", variant: "destructive" });
    }
  };

  const markAll = async () => {
    const res = await markAllNotificationsReadAction();
    if (res.ok) {
      toast({ title: "اعلان‌ها", description: res.message });
      refresh();
    } else {
      toast({ title: "اعلان‌ها", description: res.error ?? "عملیات ناموفق بود.", variant: "destructive" });
    }
  };

  return (
    <section
      aria-label="اعلان‌های سامانه"
      className="mt-4 bg-surface-container-lowest rounded-2xl elevation-1 border border-outline-variant/30 overflow-hidden"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 px-4 py-3 text-right hover:bg-surface-container/60 transition-colors"
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <span className="relative shrink-0">
            <MSymbol name="notifications" size={22} className="text-secondary" />
            {unread > 0 && (
              <span className="absolute -top-1.5 -left-2 bg-pomegranate text-white text-[10px] font-bold rounded-full min-w-[1.1rem] h-[1.1rem] px-1 flex items-center justify-center leading-none shadow-sm">
                {faNum(unread)}
              </span>
            )}
          </span>
          <span className="text-sm font-bold text-primary">{title}</span>
          {unread > 0 && (
            <span className="text-[11px] font-bold text-secondary bg-secondary/10 rounded-full px-2 py-0.5 whitespace-nowrap">
              {faNum(unread)} خوانده‌نشده
            </span>
          )}
        </span>
        <MSymbol name={open ? "expand_less" : "expand_more"} size={20} className="text-on-surface-variant shrink-0" />
      </button>

      {open && (
        <div className="border-t border-outline-variant/30">
          <div className="flex items-center justify-between gap-2 px-4 py-2 bg-surface-container/70 border-b border-outline-variant/20">
            <span className="text-[11px] text-on-surface-variant">
              آخرین رویدادهای سایت برای شما — با دکمهٔ تیک خوانده‌شده و دکمهٔ سطل حذف، هر ردیف را مدیریت کنید
            </span>
            <button
              type="button"
              onClick={markAll}
              disabled={unread === 0}
              className="text-[11px] font-bold text-secondary hover:text-primary flex items-center gap-1 disabled:opacity-40 shrink-0"
            >
              <MSymbol name="done_all" size={15} />
              خواندن همه
            </button>
          </div>

          {notifications.length === 0 ? (
            <div className="px-4 py-8 text-center flex flex-col items-center gap-2">
              <MSymbol name="notifications_off" size={30} className="text-outline" />
              <p className="text-xs text-on-surface-variant">
                در حال حاضر رخداد جدیدی ثبت نشده است؛ اتفاقات سایت (سفارش‌ها، دیدگاه‌ها، ثبت‌نام‌ها…) اینجا نمایش داده می‌شود.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-outline-variant/20 max-h-80 overflow-y-auto">
              {notifications.map((n) => (
                <li
                  key={n.id}
                  className={cn(
                    "flex items-start gap-3 px-4 py-3 transition-colors",
                    !n.read && "bg-secondary/5"
                  )}
                >
                  <span
                    className={cn(
                      "w-9 h-9 rounded-full flex items-center justify-center shrink-0",
                      n.read ? "bg-surface-container text-on-surface-variant" : "bg-secondary/15 text-secondary"
                    )}
                    aria-hidden="true"
                  >
                    <MSymbol name={n.icon} size={18} />
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-on-surface flex items-center gap-1.5 flex-wrap">
                      {n.title}
                      {!n.read && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-pomegranate">
                          <span className="w-1.5 h-1.5 rounded-full bg-pomegranate inline-block" />
                          جدید
                        </span>
                      )}
                    </p>
                    {n.body && (
                      <p className="text-[11px] text-on-surface-variant mt-0.5 leading-relaxed">{n.body}</p>
                    )}
                    <p className="text-[10px] text-outline mt-1">{faDateTime(n.createdAt)}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0 self-center">
                    {!n.read && (
                      <button
                        type="button"
                        onClick={() => run(n.id, markNotificationReadAction)}
                        disabled={busyId === n.id}
                        aria-label="علامت‌گذاری به‌عنوان خوانده‌شده"
                        title="خوانده‌شده"
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-secondary hover:bg-secondary/10 transition-colors disabled:opacity-50"
                      >
                        <MSymbol name="check" size={17} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => run(n.id, deleteNotificationAction)}
                      disabled={busyId === n.id}
                      aria-label="حذف اعلان"
                      title="حذف"
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:text-error hover:bg-error-container/50 transition-colors disabled:opacity-50"
                    >
                      <MSymbol name="delete" size={17} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

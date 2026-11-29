"use server";

import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import type { ActionResult } from "@/lib/actions/auth";

/**
 * Notification feed management for the admin panel and artisan dashboards.
 * Authorization: ADMIN rows are manageable by any ADMIN; SELLER rows only by
 * the artisan who owns them (checked server-side, never from the client).
 */

async function canManage(
  notification: { audience: string; sellerId: string | null },
  user: { role: string; id: string }
): Promise<boolean> {
  if (notification.audience === "ADMIN") return user.role === "ADMIN";
  if (notification.audience === "SELLER") return notification.sellerId === user.id;
  return false;
}

export async function markNotificationReadAction(id: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || user.role === "BUYER") return { ok: false, error: "ابتدا وارد حساب خود شوید." };
  const notification = await db.notification.findUnique({ where: { id } });
  if (!notification) return { ok: false, error: "اعلان یافت نشد." };
  if (!(await canManage(notification, user))) return { ok: false, error: "به این اعلان دسترسی ندارید." };
  await db.notification.update({ where: { id }, data: { read: true } });
  return { ok: true, message: "اعلان به‌عنوان خوانده‌شده علامت خورد." };
}

export async function deleteNotificationAction(id: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || user.role === "BUYER") return { ok: false, error: "ابتدا وارد حساب خود شوید." };
  const notification = await db.notification.findUnique({ where: { id } });
  if (!notification) return { ok: false, error: "اعلان یافت نشد." };
  if (!(await canManage(notification, user))) return { ok: false, error: "به این اعلان دسترسی ندارید." };
  await db.notification.delete({ where: { id } });
  return { ok: true, message: "اعلان حذف شد." };
}

/** Mark every unread notification in the caller's scope as read. */
export async function markAllNotificationsReadAction(): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || user.role === "BUYER") return { ok: false, error: "ابتدا وارد حساب خود شوید." };
  const where =
    user.role === "ADMIN" ? { audience: "ADMIN", read: false } : { audience: "SELLER", sellerId: user.id, read: false };
  const res = await db.notification.updateMany({ where, data: { read: true } });
  return {
    ok: true,
    message: res.count > 0 ? `${res.count} اعلان خوانده‌شده علامت خورد.` : "اعلان خوانده‌نشده‌ای وجود ندارد.",
  };
}

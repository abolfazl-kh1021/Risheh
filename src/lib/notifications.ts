/**
 * In-site notification helpers — the site-events feed for admins and artisans.
 *
 * Writers NEVER throw: a failed notification must not break the main action
 * (order finalization, review creation, …). Failures are swallowed on purpose.
 */
import { db } from "@/lib/db";

export type NotifyInput = {
  icon?: string; // Material Symbol name (default: notifications)
  title: string;
  body?: string;
  linkView?: string; // in-app view to open when clicked
  linkParam?: string;
};

/** Write one notification for the admin panel feed. */
export async function notifyAdmins(input: NotifyInput): Promise<void> {
  try {
    await db.notification.create({
      data: {
        audience: "ADMIN",
        icon: input.icon ?? "notifications",
        title: input.title,
        body: input.body ?? null,
        linkView: input.linkView ?? null,
        linkParam: input.linkParam ?? null,
      },
    });
  } catch {
    // intentional: notifications are best-effort
  }
}

/** Write one notification for a specific artisan (seller) dashboard. */
export async function notifySeller(sellerId: string, input: NotifyInput): Promise<void> {
  try {
    await db.notification.create({
      data: {
        audience: "SELLER",
        sellerId,
        icon: input.icon ?? "notifications",
        title: input.title,
        body: input.body ?? null,
        linkView: input.linkView ?? null,
        linkParam: input.linkParam ?? null,
      },
    });
  } catch {
    // intentional: notifications are best-effort
  }
}

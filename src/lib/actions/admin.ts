"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { invalidatePublicCatalog } from "@/lib/data";
import { notifySeller } from "@/lib/notifications";
import { LAB_STATUS_FA } from "@/lib/fa";
import type { ActionResult } from "@/lib/actions/auth";

/**
 * Admin actions — every privileged operation re-checks the ADMIN role
 * on the server. Client-side role values are never trusted.
 */

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user) return null;
  if (user.role !== "ADMIN") return null;
  return user;
}

async function audit(actor: string, action: string, target: string, detail?: string) {
  await db.auditLog.create({ data: { actor, action, target, detail } });
}

export async function decideMemberRequestAction(
  requestId: string,
  decision: "APPROVED" | "REJECTED"
): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "این عملیات نیازمند دسترسی مدیریت است." };

  const request = await db.memberRequest.findUnique({
    where: { id: requestId },
    include: { user: { select: { email: true, phone: true, name: true } } },
  });
  if (!request) return { ok: false, error: "درخواست یافت نشد." };
  if (request.status !== "PENDING") return { ok: false, error: "این درخواست قبلاً بررسی شده است." };

  await db.memberRequest.update({
    where: { id: requestId },
    data: { status: decision, decidedAt: new Date() },
  });
  if (decision === "APPROVED") {
    await db.user.update({
      where: { id: request.userId },
      data: { verified: true, planId: request.planId },
    });
  }
  await audit(admin.phone ?? admin.email ?? admin.name, `MEMBER_${decision}`, request.workshop, request.user.phone ?? request.user.email ?? request.user.name);
  await notifySeller(request.userId, {
    icon: decision === "APPROVED" ? "workspace_premium" : "info",
    title: decision === "APPROVED" ? "عضویت شما تایید شد" : "درخواست عضویت شما رد شد",
    body:
      decision === "APPROVED"
        ? `پیوستن شما به گنجینه ریشه با پلن ${request.planId} تایید شد؛ غرفه کارگاه شما فعال است.`
        : `متاسفانه درخواست کارگاه «${request.workshop}» در بررسی مدیریت پذیرفته نشد؛ با پشتیبانی تماس بگیرید.`,
    linkView: "dashboard",
  });
  revalidatePath("/");
  return { ok: true, message: decision === "APPROVED" ? "عضویت استادکار تایید شد." : "درخواست عضویت رد شد." };
}

export async function decideArtworkVerificationAction(
  artworkId: string,
  decision: "PUBLISHED" | "REJECTED",
  note?: string
): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "این عملیات نیازمند دسترسی مدیریت است." };

  const artwork = await db.artwork.findUnique({ where: { id: artworkId } });
  if (!artwork) return { ok: false, error: "اثر یافت نشد." };
  if (decision === "PUBLISHED") {
    const unapprovedImages = await db.imageStudioAsset.count({
      where: { artworkId, status: { not: "APPROVED" } },
    });
    if (unapprovedImages > 0) {
      return { ok: false, error: "ابتدا همه تصاویر اثر را در بخش استودیوی تصاویر هوشمند بررسی و تایید کنید." };
    }
  }

  await db.artwork.update({ where: { id: artworkId }, data: { status: decision } });
  const record = await db.authenticityRecord.findUnique({ where: { artworkId } });
  if (record) {
    await db.authenticityRecord.update({
      where: { id: record.id },
      data: {
        status: decision === "PUBLISHED" ? "VERIFIED" : "REJECTED",
        labStatus: decision === "PUBLISHED" ? "ISSUED" : "QUEUED",
        inspector: admin.name,
        issuedAt: decision === "PUBLISHED" ? new Date() : null,
        notes: note || record.notes,
      },
    });
    await db.verificationEvent.create({
      data: {
        recordId: record.id,
        actor: admin.phone ?? admin.email ?? admin.name,
        action: decision === "PUBLISHED" ? "ISSUED" : "REJECTED",
        detail: note || (decision === "PUBLISHED" ? "شناسنامه اصالت صادر شد." : "عدم تایید اثر توسط مدیریت."),
      },
    });
  }
  await audit(admin.phone ?? admin.email ?? admin.name, decision === "PUBLISHED" ? "VERIFY_ARTWORK" : "REJECT_ARTWORK", artwork.code, note);
  await notifySeller(artwork.sellerId, {
    icon: decision === "PUBLISHED" ? "workspace_premium" : "error_outline",
    title: decision === "PUBLISHED" ? "اثر شما منتشر شد" : "اثر شما تایید نشد",
    body:
      decision === "PUBLISHED"
        ? `اثر «${artwork.title}» (${artwork.code}) پس از کارشناسی تایید شد و شناسنامه اصالت آن صادر گردید.`
        : `اثر «${artwork.title}» (${artwork.code}) در بررسی مدیریت پذیرفته نشد${note ? `: ${note}` : "؛ با پشتیبانی تماس بگیرید."}`,
    linkView: "artworks",
  });
  invalidatePublicCatalog();
  revalidatePath("/");
  return {
    ok: true,
    message: decision === "PUBLISHED" ? "اثر منتشر و شناسنامه اصالت آن صادر شد." : "اثر رد شد.",
  };
}

export async function updateLabStatusAction(
  recordId: string,
  labStatus: "QUEUED" | "IN_LAB" | "TESTS_DONE" | "ISSUED"
): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "این عملیات نیازمند دسترسی مدیریت است." };

  const record = await db.authenticityRecord.findUnique({ where: { id: recordId } });
  if (!record) return { ok: false, error: "پرونده اصالت یافت نشد." };

  await db.authenticityRecord.update({
    where: { id: recordId },
    data: {
      labStatus,
      status: labStatus === "ISSUED" ? "VERIFIED" : record.status,
      issuedAt: labStatus === "ISSUED" ? new Date() : record.issuedAt,
      inspector: admin.name,
    },
  });
  const labArtwork = await db.artwork.findUnique({ where: { id: record.artworkId }, select: { sellerId: true, title: true, code: true } });
  if (labArtwork) {
    await notifySeller(labArtwork.sellerId, {
      icon: "biotech",
      title: "تغییر وضعیت آزمایشگاه اثر شما",
      body: `وضعیت پرونده اصالت اثر «${labArtwork.title}» (${labArtwork.code}) به «${LAB_STATUS_FA[labStatus] ?? labStatus}» تغییر کرد.`,
      linkView: "lab",
    });
  }
  await db.verificationEvent.create({
    data: {
      recordId,
      actor: admin.phone ?? admin.email ?? admin.name,
      action: labStatus,
      detail: `وضعیت آزمایشگاه به ${labStatus} تغییر یافت.`,
    },
  });
  await audit(admin.phone ?? admin.email ?? admin.name, "LAB_STATUS", record.hologramCode, labStatus);
  invalidatePublicCatalog(); // authenticity.labStatus is part of the artwork DTO
  revalidatePath("/");
  return { ok: true, message: "وضعیت پرونده آزمایشگاه به‌روزرسانی شد." };
}

export async function decideSettlementAction(
  settlementId: string,
  decision: "APPROVED" | "PAID" | "REJECTED",
  adminNote?: string
): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "این عملیات نیازمند دسترسی مدیریت است." };

  const settlement = await db.settlementRequest.findUnique({ where: { id: settlementId } });
  if (!settlement) return { ok: false, error: "درخواست تسویه یافت نشد." };
  if (settlement.status === "PAID") return { ok: false, error: "این تسویه قبلاً پرداخت شده است." };

  await db.settlementRequest.update({
    where: { id: settlementId },
    data: { status: decision, adminNote: adminNote || null, decidedAt: new Date() },
  });
  if (decision === "PAID") {
    await db.ledgerEntry.create({
      data: {
        sellerId: settlement.sellerId,
        kind: "PAYOUT",
        amount: -settlement.amount,
        detail: `واریز شبا ${settlement.iban} — تسویه تاییدشده`,
        status: "CLEARED",
      },
    });
  }
  await audit(admin.phone ?? admin.email ?? admin.name, `SETTLE_${decision}`, settlement.iban, `${settlement.amount} تومان`);
  await notifySeller(settlement.sellerId, {
    icon: "account_balance_wallet",
    title:
      decision === "PAID"
        ? "تسویه شما واریز شد"
        : decision === "APPROVED"
          ? "درخواست تسویه تایید شد"
          : "درخواست تسویه رد شد",
    body:
      decision === "PAID"
        ? `مبلغ ${settlement.amount.toLocaleString("fa-IR")} تومان به شبا ${settlement.iban} واریز شد (نمایشی).`
        : decision === "APPROVED"
          ? `درخواست تسویه ${settlement.amount.toLocaleString("fa-IR")} تومانی شما تایید شد و در نوبت واریز است.`
          : `درخواست تسویه ${settlement.amount.toLocaleString("fa-IR")} تومانی رد شد${adminNote ? `: ${adminNote}` : "؛ با پشتیبانی تماس بگیرید."}`,
    linkView: "finance",
  });
  revalidatePath("/");
  return {
    ok: true,
    message:
      decision === "PAID"
        ? "تسویه به‌عنوان واریز شده ثبت شد (نمایشی — بدون انتقال پول واقعی)."
        : decision === "APPROVED"
          ? "درخواست تسویه تایید شد."
          : "درخواست تسویه رد شد.",
  };
}

export async function markMessageHandledAction(messageId: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "این عملیات نیازمند دسترسی مدیریت است." };
  await db.contactMessage.update({ where: { id: messageId }, data: { handled: true } });
  revalidatePath("/");
  return { ok: true, message: "پیام به‌عنوان بررسی‌شده علامت خورد." };
}

const deliveryDisputeDecisionSchema = z.object({
  disputeId: z.string().min(1),
  status: z.enum(["CONTACTING", "RESOLVED"]),
  adminNote: z.string().max(800).optional().or(z.literal("")),
});

export async function updateDeliveryDisputeAction(
  input: z.input<typeof deliveryDisputeDecisionSchema>
): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "این عملیات نیازمند دسترسی مدیریت است." };
  const parsed = deliveryDisputeDecisionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "اطلاعات تغییر وضعیت اعتراض معتبر نیست." };
  const dispute = await db.deliveryDispute.findUnique({
    where: { id: parsed.data.disputeId },
    include: { order: { select: { orderNumber: true } } },
  });
  if (!dispute) return { ok: false, error: "پرونده اعتراض مشتری پیدا نشد." };
  if (dispute.status === "RESOLVED") return { ok: false, error: "این پرونده قبلاً حل‌شده ثبت شده است." };

  const now = new Date();
  await db.deliveryDispute.update({
    where: { id: dispute.id },
    data: {
      status: parsed.data.status,
      adminNote: parsed.data.adminNote?.trim() || null,
      ...(parsed.data.status === "CONTACTING" ? { contactedAt: dispute.contactedAt ?? now } : {}),
      ...(parsed.data.status === "RESOLVED" ? { resolvedAt: now } : {}),
    },
  });
  await audit(admin.phone ?? admin.email ?? admin.name, "DELIVERY_DISPUTE_" + parsed.data.status, dispute.order.orderNumber, parsed.data.adminNote || undefined);
  revalidatePath("/");
  return {
    ok: true,
    message: parsed.data.status === "CONTACTING"
      ? "وضعیت پرونده به «در حال پیگیری و تماس با مشتری» تغییر کرد."
      : "پرونده اعتراض به‌عنوان حل‌شده ثبت شد.",
  };
}

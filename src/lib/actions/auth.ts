"use server";

import { z } from "zod";
import { randomBytes, randomInt, scryptSync, timingSafeEqual } from "crypto";
import { db } from "@/lib/db";
import {
  createSession,
  destroySession,
  getCurrentUser,
  hashPassword,
  rateLimit,
  verifyPassword,
} from "@/lib/session";
import { toEnDigits } from "@/lib/fa";
import { notifyAdmins } from "@/lib/notifications";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

/** Normalize an Iranian mobile number to the canonical 09XXXXXXXXX form. */
function normalizePhone(raw: string): string | null {
  const en = toEnDigits(raw).replace(/[\s\-()+]/g, "");
  const withCountry = en.replace(/^\+?98/, "0").replace(/^9(\d{9})$/, "0$1");
  return /^09\d{9}$/.test(withCountry) ? withCountry : null;
}

function hashCode(code: string): string {
  const salt = randomBytes(12).toString("hex");
  return `${salt}:${scryptSync(code, salt, 32).toString("hex")}`;
}

function verifyHashedCode(code: string, stored: string): boolean {
  try {
    const [salt, hash] = stored.split(":");
    if (!salt || !hash) return false;
    const candidate = scryptSync(code, salt, 32);
    const expected = Buffer.from(hash, "hex");
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

// ---------- Registration (phone + demo OTP, two steps) ----------

const registerSchema = z.object({
  name: z.string().min(2, "نام باید حداقل ۲ نویسه باشد").max(60),
  phone: z
    .string()
    .refine((v) => normalizePhone(v) !== null, "شماره موبایل معتبر نیست (مثال: 09123456789)"),
  email: z.string().email("نشانی رایانامه معتبر نیست").optional().or(z.literal("")),
  password: z.string().min(8, "گذرواژه باید حداقل ۸ نویسه باشد").max(100),
  role: z.enum(["BUYER", "ARTISAN"]).default("BUYER"),
  workshop: z.string().max(120).optional().or(z.literal("")),
  province: z.string().max(40).optional().or(z.literal("")),
  agree: z.boolean().default(false),
});

export type RegisterStepOneResult =
  | {
      ok: true;
      demoCode: string;
      expiresInSec: number;
      message: string;
    }
  | { ok: false; error: string };

/**
 * Step 1 of registration — validates the payload, makes sure the phone number
 * is not already registered, issues a 6-digit OTP and (because no SMS provider
 * is configured in this demo) returns the code so the UI can show it on screen,
 * clearly labeled as demo. The payload is snapshotted into the OTP row so the
 * completion step cannot be tampered with.
 */
export async function requestRegisterOtpAction(
  input: z.input<typeof registerSchema>
): Promise<RegisterStepOneResult> {
  if (!rateLimit("register-otp", 8, 60_000)) {
    return { ok: false, error: "درخواست کد بیش از حد مجاز است؛ یک دقیقه بعد تلاش کنید." };
  }
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "ورودی نامعتبر است" };
  }
  const data = parsed.data;
  if (!data.agree) {
    return { ok: false, error: "برای عضویت باید شرایط اصالت و حریم خصوصی را بپذیرید." };
  }
  const phone = normalizePhone(data.phone)!;

  const existing = await db.user.findFirst({ where: { OR: [{ phone }, ...(data.email ? [{ email: data.email.trim().toLowerCase() }] : [])] } });
  if (existing) {
    return {
      ok: false,
      error:
        existing.phone === phone
          ? "این شماره قبلاً ثبت‌نام کرده است؛ از بخش «ورود» با همان شماره و گذرواژه وارد شوید."
          : "این رایانامه پیش‌تر ثبت شده است؛ رایانامه دیگری وارد کنید یا آن را خالی بگذارید.",
    };
  }

  const code = String(randomInt(100000, 999999));
  const payload = JSON.stringify({
    name: data.name.trim(),
    phone,
    email: data.email?.trim().toLowerCase() || null,
    passwordHash: hashPassword(data.password),
    role: data.role,
    workshop: data.workshop?.trim() || null,
    province: data.province?.trim() || null,
  });
  // Invalidate previous unconsumed codes for this phone, then store the new one.
  await db.phoneOtp.updateMany({
    where: { phone, consumed: false },
    data: { consumed: true },
  });
  await db.phoneOtp.create({
    data: {
      phone,
      codeHash: hashCode(code),
      purpose: "REGISTER",
      payload,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    },
  });

  return {
    ok: true,
    demoCode: code,
    expiresInSec: 300,
    message:
      "حالت نمایشی: سرویس پیامک پیکربندی نشده است؛ کد تایید به‌جای ارسال پیامک همین‌جا نمایش داده می‌شود.",
  };
}

/** Step 2 of registration — verifies the OTP and creates the account + session. */
export async function completeRegisterAction(input: {
  phone: string;
  code: string;
}): Promise<ActionResult & { role?: string }> {
  if (!rateLimit("register-complete", 20, 60_000)) {
    return { ok: false, error: "تلاش‌های بیش از حد مجاز؛ یک دقیقه بعد تلاش کنید." };
  }
  const phone = normalizePhone(input.phone ?? "");
  const code = toEnDigits(input.code ?? "").trim();
  if (!phone) return { ok: false, error: "شماره موبایل معتبر نیست." };
  if (!/^\d{6}$/.test(code)) return { ok: false, error: "کد تایید باید ۶ رقم باشد." };

  const otp = await db.phoneOtp.findFirst({
    where: { phone, consumed: false, purpose: "REGISTER", expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
  if (!otp) {
    return { ok: false, error: "کد فعالی برای این شماره یافت نشد؛ دوباره کد بگیرید." };
  }
  if (otp.attempts >= 5) {
    await db.phoneOtp.update({ where: { id: otp.id }, data: { consumed: true } });
    return { ok: false, error: "تعداد تلاش‌های کد بیش از حد مجاز بود؛ کد جدید بگیرید." };
  }
  if (!verifyHashedCode(code, otp.codeHash)) {
    await db.phoneOtp.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
    return { ok: false, error: "کد وارد‌شده نادرست است." };
  }

  const payload = JSON.parse(otp.payload ?? "{}") as {
    name?: string;
    email?: string | null;
    passwordHash?: string;
    role?: string;
    workshop?: string | null;
    province?: string | null;
  };
  if (!payload.name || !payload.passwordHash) {
    return { ok: false, error: "اطلاعات ثبت‌نام کامل نیست؛ از ابتدا ثبت‌نام کنید." };
  }

  // Phone could have been registered while the code was pending — re-check.
  const clash = await db.user.findUnique({ where: { phone }, select: { id: true } });
  if (clash) {
    return { ok: false, error: "این شماره در همین لحظه ثبت شده است؛ وارد شوید." };
  }

  const role = payload.role === "ARTISAN" ? "ARTISAN" : "BUYER";
  const user = await db.user.create({
    data: {
      phone,
      email: payload.email ?? null,
      passwordHash: payload.passwordHash,
      name: payload.name,
      role,
      shopTitle: role === "ARTISAN" ? (payload.workshop ?? "کارگاه هنری") : null,
      province: payload.province ?? null,
      verified: false,
    },
  });
  if (role === "ARTISAN") {
    await db.memberRequest.create({
      data: {
        userId: user.id,
        planId: "bronze",
        workshop: payload.workshop || "کارگاه هنری",
        province: payload.province || "—",
        status: "PENDING",
      },
    });
    await db.auditLog.create({
      data: {
        actor: phone,
        action: "MEMBER_REQUEST",
        target: payload.workshop || payload.name,
        detail: "درخواست پیوستن استادکار جدید",
      },
    });
  }
  await db.phoneOtp.update({ where: { id: otp.id }, data: { consumed: true } });
  await createSession(user.id);
  await notifyAdmins({
    icon: "person_add",
    title: role === "ARTISAN" ? "درخواست عضویت استادکار جدید" : "کاربر جدید ثبت‌نام کرد",
    body:
      role === "ARTISAN"
        ? `${payload.name} با شماره ${phone} درخواست پیوستن به گنجینه را ثبت کرد؛ در صف بررسی است.`
        : `${payload.name} با شماره ${phone} به خانواده ریشه پیوست.`,
    linkView: "admin",
  });
  return {
    ok: true,
    role,
    message:
      role === "ARTISAN"
        ? "ثبت‌نام انجام شد؛ درخواست عضویت استادکار شما در صف بررسی است."
        : "ثبت‌نام با موفقیت انجام شد.",
  };
}

// ---------- Login (phone + password — registered numbers only) ----------

const loginSchema = z.object({
  phone: z
    .string()
    .refine((v) => normalizePhone(v) !== null, "شماره موبایل معتبر نیست (مثال: 09123456789)"),
  password: z.string().min(1, "گذرواژه الزامی است"),
});

export async function loginAction(input: z.input<typeof loginSchema>): Promise<ActionResult> {
  if (!rateLimit("login", 15, 60_000)) {
    return { ok: false, error: "تلاش‌های ناموفق بیش از حد مجاز؛ لطفاً یک دقیقه صبر کنید." };
  }
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "ورودی نامعتبر است" };
  }
  const phone = normalizePhone(parsed.data.phone)!;
  const user = await db.user.findUnique({ where: { phone } });
  if (!user) {
    return {
      ok: false,
      error: "این شماره در ریشه ثبت‌نام نکرده است؛ ابتدا از بخش «ایجاد حساب کاربری» عضو شوید.",
    };
  }
  if (!verifyPassword(parsed.data.password, user.passwordHash)) {
    return { ok: false, error: "شماره موبایل یا گذرواژه نادرست است." };
  }
  await createSession(user.id);
  return { ok: true };
}

// ---------- Login with one-time code (demo OTP — registered phones only) ----------

/**
 * Step 1 of code-login — the phone number MUST already be registered (rule #4:
 * only registered numbers can sign in). Because no SMS provider is configured,
 * the 6-digit code is returned and shown on screen, clearly labeled as demo.
 */
export async function requestLoginOtpAction(input: {
  phone: string;
}): Promise<{ ok: true; demoCode: string; expiresInSec: number; message: string } | { ok: false; error: string }> {
  if (!rateLimit("login-otp", 8, 60_000)) {
    return { ok: false, error: "درخواست کد بیش از حد مجاز است؛ یک دقیقه بعد تلاش کنید." };
  }
  const phone = normalizePhone(input.phone ?? "");
  if (!phone) return { ok: false, error: "شماره موبایل معتبر نیست (مثال: 09123456789)" };

  const user = await db.user.findUnique({ where: { phone }, select: { id: true, name: true } });
  if (!user) {
    return {
      ok: false,
      error: "این شماره در ریشه ثبت‌نام نکرده است؛ ابتدا از بخش «ایجاد حساب کاربری» عضو شوید.",
    };
  }

  const code = String(randomInt(100000, 999999));
  await db.phoneOtp.updateMany({
    where: { phone, purpose: "LOGIN", consumed: false },
    data: { consumed: true },
  });
  await db.phoneOtp.create({
    data: {
      phone,
      codeHash: hashCode(code),
      purpose: "LOGIN",
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    },
  });
  return {
    ok: true,
    demoCode: code,
    expiresInSec: 300,
    message: "حالت نمایشی: سرویس پیامک پیکربندی نشده است؛ کد ورود به‌جای ارسال پیامک همین‌جا نمایش داده می‌شود.",
  };
}

/** Step 2 of code-login — verify the OTP and open the session. */
export async function completeLoginOtpAction(input: { phone: string; code: string }): Promise<ActionResult> {
  if (!rateLimit("login-otp-complete", 20, 60_000)) {
    return { ok: false, error: "تلاش‌های بیش از حد مجاز؛ یک دقیقه بعد تلاش کنید." };
  }
  const phone = normalizePhone(input.phone ?? "");
  const code = toEnDigits(input.code ?? "").trim();
  if (!phone) return { ok: false, error: "شماره موبایل معتبر نیست." };
  if (!/^\d{6}$/.test(code)) return { ok: false, error: "کد تایید باید ۶ رقم باشد." };

  const otp = await db.phoneOtp.findFirst({
    where: { phone, consumed: false, purpose: "LOGIN", expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
  if (!otp) {
    return { ok: false, error: "کد فعالی برای این شماره یافت نشد؛ دوباره کد بگیرید." };
  }
  if (otp.attempts >= 5) {
    await db.phoneOtp.update({ where: { id: otp.id }, data: { consumed: true } });
    return { ok: false, error: "تعداد تلاش‌های کد بیش از حد مجاز بود؛ کد جدید بگیرید." };
  }
  if (!verifyHashedCode(code, otp.codeHash)) {
    await db.phoneOtp.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
    return { ok: false, error: "کد وارد‌شده نادرست است." };
  }

  const user = await db.user.findUnique({ where: { phone }, select: { id: true } });
  if (!user) return { ok: false, error: "این شماره ثبت‌نام نکرده است؛ ابتدا عضو شوید." };

  await db.phoneOtp.update({ where: { id: otp.id }, data: { consumed: true } });
  await createSession(user.id);
  return { ok: true };
}

export async function logoutAction(): Promise<ActionResult> {
  await destroySession();
  return { ok: true };
}

const profileSchema = z.object({
  name: z.string().min(2).max(60),
  bio: z.string().max(600).optional().or(z.literal("")),
});

export async function updateProfileAction(
  input: z.input<typeof profileSchema>
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "ابتدا وارد حساب خود شوید." };
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "ورودی نامعتبر" };
  await db.user.update({
    where: { id: user.id },
    data: {
      name: parsed.data.name.trim(),
      bio: parsed.data.bio?.trim() || null,
    },
  });
  return { ok: true, message: "پروفایل به‌روزرسانی شد." };
}

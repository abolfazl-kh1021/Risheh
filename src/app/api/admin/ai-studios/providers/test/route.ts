import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import {
  decryptApiKey,
  isCloudflareGlobalApiKey,
  getAiStudioProvider,
  providerEndpoint,
  type AiStudioKind,
} from "@/lib/ai-studios/provider";

export const runtime = "nodejs";
export const maxDuration = 30;

type CloudflareEnvelope = {
  success?: boolean;
  result?: {
    status?: string;
    image?: string;
    input?: unknown;
    output?: unknown;
  } | null;
  errors?: Array<{ code?: number; message?: string; error_chain?: Array<{ message?: string }> }>;
  messages?: Array<{ code?: number; message?: string; error_chain?: Array<{ message?: string }> }>;
};

async function readJson(response: Response): Promise<CloudflareEnvelope | null> {
  const raw = await response.text().catch(() => "");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CloudflareEnvelope;
  } catch {
    return null;
  }
}

async function verifyCloudflareToken(token: string, accountId: string): Promise<{
  valid: boolean;
  status: number;
  tokenStatus?: string;
  tokenType: "USER" | "ACCOUNT" | "LEGACY";
  detail: string;
}> {
  // Cloudflare has two distinct token families:
  // cfut_ -> User API Token -> /user/tokens/verify
  // cfat_ -> Account API Token -> /accounts/{id}/tokens/verify
  // The verification endpoints are not interchangeable.
  const accountIdPattern = /^[A-Za-z0-9_-]{16,64}$/;
  if (!accountIdPattern.test(accountId)) {
    return {
      valid: false,
      status: 400,
      tokenType: "LEGACY",
      detail: "Account ID از آدرس API قابل استخراج یا معتبر نیست.",
    };
  }

  const candidates: Array<{ type: "USER" | "ACCOUNT" | "LEGACY"; path: string }> =
    token.startsWith("cfut_")
      ? [{ type: "USER", path: "/user/tokens/verify" }]
      : token.startsWith("cfat_")
        ? [{ type: "ACCOUNT", path: "/accounts/" + accountId + "/tokens/verify" }]
        : [
            // Older tokens did not have a visible prefix. Try the user-token
            // verifier first, then the account-token verifier for compatibility.
            { type: "LEGACY", path: "/user/tokens/verify" },
            { type: "LEGACY", path: "/accounts/" + accountId + "/tokens/verify" },
          ];

  let lastResult: {
    valid: boolean;
    status: number;
    tokenStatus?: string;
    tokenType: "USER" | "ACCOUNT" | "LEGACY";
    detail: string;
  } = {
    valid: false,
    status: 401,
    tokenType: token.startsWith("cfat_") ? "ACCOUNT" : token.startsWith("cfut_") ? "USER" : "LEGACY",
    detail: "Cloudflare could not verify this API token.",
  };

  for (const candidate of candidates) {
    const response = await fetch(
      "https://api.cloudflare.com/client/v4" + candidate.path,
      {
        method: "GET",
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/json",
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      },
    );
    const payload = await readJson(response);
    const tokenStatus = payload?.result?.status;
    const valid = response.ok && payload?.success === true && tokenStatus === "active";
    const detail = [
      ...(payload?.errors || []),
      ...(payload?.messages || []),
    ]
      .map((item) => {
        const chain = Array.isArray((item as { error_chain?: Array<{ message?: string }> }).error_chain)
          ? (item as { error_chain?: Array<{ message?: string }> }).error_chain?.map((entry) => entry.message).filter(Boolean).join(" → ")
          : "";
        return [item.code ? "Cloudflare code " + item.code : "", item.message || "", chain].filter(Boolean).join(": ");
      })
      .join("؛ ")
      .slice(0, 350);

    lastResult = {
      valid,
      status: response.status,
      tokenStatus,
      tokenType: candidate.type,
      detail: detail || (valid ? "Token is active." : "Cloudflare could not verify this API token."),
    };
    if (valid) return lastResult;
  }

  return lastResult;
}

export async function POST(req: NextRequest) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  }

  const body = await req.json().catch(() => null) as { studio?: string } | null;
  const studio = body?.studio === "IMAGE" || body?.studio === "THREE_D"
    ? body.studio as AiStudioKind
    : null;
  if (!studio) {
    return NextResponse.json({ ok: false, error: "نوع استودیو معتبر نیست." }, { status: 400 });
  }

  const provider = await getAiStudioProvider(studio);
  if (!provider) {
    return NextResponse.json({ ok: false, error: "ابتدا تنظیمات این استودیو را ذخیره کنید." }, { status: 409 });
  }

  const testedAt = new Date();

  const saveResult = async (success: boolean, message: string, status: number) => {
    await db.aiStudioProvider.update({
      where: { studio },
      data: {
        lastTestedAt: testedAt,
        lastTestStatus: success ? "SUCCESS" : "FAILED",
        lastTestMessage: message.slice(0, 500),
      },
    });
    return NextResponse.json(
      {
        ok: success,
        testedAt: testedAt.toISOString(),
        status,
        message,
        error: success ? undefined : message,
      },
      {
        status: success ? 200 : 502,
        headers: { "Cache-Control": "no-store" },
      },
    );
  };

  try {
    const key = decryptApiKey(provider.apiKeyEncrypted);
    const isPhotoroomImageEdit =
      provider.protocol === "PHOTOROOM_IMAGE_EDIT" ||
      new URL(provider.baseUrl).hostname.toLowerCase() === "image-api.photoroom.com";

    if (isPhotoroomImageEdit) {
      // Always force the documented sandbox prefix for this demo so a
      // production key cannot accidentally incur paid image-edit charges.
      const sandboxKey = key.startsWith("sandbox_") ? key : "sandbox_" + key;
      const response = await fetch(providerEndpoint(provider.baseUrl, "/v2/account"), {
        method: "GET",
        headers: {
          "x-api-key": sandboxKey,
          Accept: "application/json",
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });
      const raw = await response.text().catch(() => "");
      const account = raw ? (() => {
        try {
          return JSON.parse(raw) as {
            images?: { available?: number; subscription?: number };
            credits?: { available?: number; subscription?: number };
            plan?: string;
            error?: string;
            message?: string;
          };
        } catch {
          return null;
        }
      })() : null;

      if (!response.ok) {
        const detail = account?.error || account?.message || raw.slice(0, 400).replace(/\\s+/g, " ").trim();
        const message = response.status === 401 || response.status === 403
          ? "Photoroom کلید API را نپذیرفت (HTTP " + response.status + "). کلید خام حساب را وارد کنید؛ سایت خودش پیشوند sandbox_ را برای تست رایگان اضافه می‌کند. مطمئن شوید کلید از داشبورد API Photoroom گرفته شده، نه رمز ورود حساب."
          : response.status === 402 || response.status === 429
            ? "سهمیه یا محدودیت درخواست Photoroom Sandbox در دسترس نیست (HTTP " + response.status + "). سقف Sandbox برابر ۱۰۰ درخواست در روز و ۱۰۰۰ درخواست در ماه است. " + detail
            : "Photoroom با HTTP " + response.status + " پاسخ داد. " + detail;
        return await saveResult(false, message, response.status);
      }

      if (!account || (!account.images && !account.credits && !account.plan)) {
        return await saveResult(
          false,
          "Photoroom پاسخ موفق HTTP داد، اما ساختار حساب قابل تشخیص نیست. پاسخ API با مستندات /v2/account مطابقت ندارد.",
          response.status,
        );
      }

      const available = account.credits?.available ?? account.images?.available;
      const subscription = account.credits?.subscription ?? account.images?.subscription;
      const usageText = typeof available === "number"
        ? " اعتبار/تصویر باقی‌مانده: " + available + (typeof subscription === "number" ? " از " + subscription : "") + "."
        : "";
      return await saveResult(
        true,
        "اتصال به Photoroom Sandbox موفق است. API Key پذیرفته شد و حساب قابل دسترسی است." +
          usageText +
          " تست اتصال سهمیه را بررسی کرد؛ برای تست واقعی تولید، یک تصویر صف‌شده را با دکمه «پردازش با API تنظیم‌شده» اجرا کنید. خروجی Sandbox واترمارک دارد.",
        response.status,
      );
    }

    const isCloudflareWorkersAI =
      provider.protocol === "CLOUDFLARE_WORKERS_AI" ||
      new URL(provider.baseUrl).hostname.toLowerCase() === "api.cloudflare.com";

    if (isCloudflareWorkersAI) {
      if (isCloudflareGlobalApiKey(key)) {
        return await saveResult(
          false,
          "این مقدار با قالب Global API Key کلودفلر تشخیص داده شد، نه API Token. Global API Key را نمی‌توان با Authorization: Bearer استفاده کرد. در Cloudflare از بخش API Tokens یک User API Token با پیشوند cfut_ یا Account API Token با پیشوند cfat_ بسازید؛ یا اگر همین مقدار Global API Key است، باید احراز هویت جداگانه X-Auth-Email و X-Auth-Key پیاده‌سازی شود. برای امنیت، این استودیو عمداً فقط API Token را می‌پذیرد.",
          400,
        );
      }

      // First test the actual Workers AI permission needed by this studio.
      // Cloudflare documents this model-schema endpoint as requiring Workers AI
      // Read (or Write). A separate token-verify endpoint must not block a
      // working model token with an unrelated verification failure.
      const schemaUrl = providerEndpoint(provider.baseUrl, provider.testPath);
      const schemaResponse = await fetch(schemaUrl, {
        method: "GET",
        headers: {
          Authorization: "Bearer " + key,
          Accept: "application/json",
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      const schemaPayload = await readJson(schemaResponse);
      const schemaSuccess =
        schemaResponse.ok &&
        schemaPayload?.success === true &&
        Boolean(schemaPayload.result?.input || schemaPayload.result?.output);

      if (schemaSuccess) {
        return await saveResult(
          true,
          "اتصال واقعی به Workers AI موفق است. توکن به Schema مدل " +
            provider.model +
            " در Account انتخاب‌شده دسترسی دارد؛ اکنون می‌توانید یک تصویر آزمایشی تولید/ویرایش کنید.",
          schemaResponse.status,
        );
      }

      // Only run token verification after the real model endpoint has failed.
      // This separates a bad token from wrong account scope/permissions.
      const accountMatch = /^\/client\/v4\/accounts\/([A-Za-z0-9_-]{16,64})$/.exec(
        new URL(provider.baseUrl).pathname,
      );
      const accountId = accountMatch?.[1] || "";
      const verification = await verifyCloudflareToken(key, accountId);

      const issues = [
        ...(schemaPayload?.errors || []),
        ...(schemaPayload?.messages || []),
      ];
      const schemaDetail = issues
        .map((item) => {
          const chain = Array.isArray((item as { error_chain?: Array<{ message?: string }> }).error_chain)
            ? (item as { error_chain?: Array<{ message?: string }> }).error_chain?.map((entry) => entry.message).filter(Boolean).join(" → ")
            : "";
          return [
            item.code ? "Cloudflare code " + item.code : "",
            item.message || "",
            chain,
          ].filter(Boolean).join(": ");
        })
        .join("؛ ")
        .slice(0, 400) || "Cloudflare برای Schema مدل پاسخ موفق نداد.";

      if (verification.valid) {
        const message =
          "خود Token معتبر و فعال است (" + verification.tokenType + ")، اما درخواست واقعی مدل شکست خورد. " +
          "HTTP " + schemaResponse.status + "؛ " + schemaDetail +
          ". چون Verify Token موفق است، ساخت Token جدید لازم نیست. Account ID را با Account انتخاب‌شده در Cloudflare تطبیق دهید و مطمئن شوید مجوز Workers AI → Read برای همان Account فعال است. اگر خطای Invalid request headers باقی ماند، مقدار Token را بدون Bearer در فیلد ذخیره کنید و شناسه Ray را برای پشتیبانی Cloudflare نگه دارید.";
        const ray = schemaResponse.headers.get("cf-ray");
        return await saveResult(false, message + (ray ? " Cloudflare Ray ID: " + ray : ""), schemaResponse.status);
      }

      const tokenHint = verification.tokenType === "ACCOUNT"
        ? "کلید cfat_ از نوع Account API Token است و با endpoint مختص همان Account بررسی شد."
        : verification.tokenType === "USER"
          ? "کلید cfut_ از نوع User API Token است و با endpoint User بررسی شد."
          : "توکن قدیمی بدون پیشوند بود و مسیرهای Verify کاربر و Account بررسی شدند.";
      const verifyDetail = verification.detail || "جزئیات Verify در دسترس نبود.";
      const verifyMessage =
        "دسترسی مستقیم به مدل موفق نشد (HTTP " + schemaResponse.status + "؛ " + schemaDetail +
        "). اعتبارسنجی جداگانه توکن نیز موفق نشد (HTTP " + verification.status +
        "؛ " + verifyDetail + "). " + tokenHint +
        " این نتیجه به‌تنهایی نشانه تحریم جغرافیایی نیست؛ ابتدا باید پاسخ خام دو endpoint و Cloudflare Ray ID بررسی شود.";
      const ray = schemaResponse.headers.get("cf-ray");
      return await saveResult(
        false,
        verifyMessage + (ray ? " Cloudflare Ray ID: " + ray : ""),
        schemaResponse.status,
      );
    }

    // OpenAI-compatible or custom providers: keep the original lightweight
    // GET connectivity check.
    const url = providerEndpoint(provider.baseUrl, provider.testPath);
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: "Bearer " + key,
        Accept: "application/json, text/plain, */*",
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const raw = await response.text().catch(() => "");
    if (!response.ok) {
      const detail = raw.slice(0, 500).replace(/\s+/g, " ").trim();
      return await saveResult(
        false,
        "سرویس پاسخ داد اما وضعیت HTTP " + response.status + " برگرداند." + (detail ? " " + detail : ""),
        response.status,
      );
    }

    return await saveResult(
      true,
      "اتصال برقرار است؛ سرویس با HTTP " + response.status + " پاسخ داد.",
      response.status,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "ارتباط با API برقرار نشد.";
    await db.aiStudioProvider.update({
      where: { studio },
      data: {
        lastTestedAt: testedAt,
        lastTestStatus: "FAILED",
        lastTestMessage: message.slice(0, 500),
      },
    }).catch(() => undefined);
    return NextResponse.json(
      { ok: false, error: message },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}

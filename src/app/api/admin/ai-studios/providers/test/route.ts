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
  result?: { status?: string; image?: string } | null;
  errors?: Array<{ code?: number; message?: string }>;
  messages?: Array<{ code?: number; message?: string }>;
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
    const detail = (payload?.errors || [])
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

      // Stage 1: verify the secret itself. Do not call the model schema with a
      // token that Cloudflare already considers inactive or invalid.
      const accountMatch = /^\/client\/v4\/accounts\/([A-Za-z0-9_-]{16,64})$/.exec(new URL(provider.baseUrl).pathname);
      const accountId = accountMatch?.[1] || "";
      const verification = await verifyCloudflareToken(key, accountId);
      if (!verification.valid) {
        const tokenHint = verification.tokenType === "ACCOUNT"
          ? "کلید با پیشوند cfat_ شناسایی شد؛ این نوع باید با Account ID دقیق خودش در مسیر /accounts/{ACCOUNT_ID}/tokens/verify اعتبارسنجی شود."
          : verification.tokenType === "USER"
            ? "کلید با پیشوند cfut_ شناسایی شد؛ این نوع باید در مسیر /user/tokens/verify فعال باشد."
            : "توکن بدون پیشوند تشخیص داده شد. اگر مقدار جدید را کپی کرده‌اید، مطمئن شوید به‌جای Global API Key یا متن کامل هدر، خود API Token را وارد کرده‌اید. هدر Bearer در نسخه جدید خودکار حذف می‌شود.";
        const message =
          "مرحله ۱ از ۲ ناموفق بود: Cloudflare خود Token را تأیید نکرد. " +
          tokenHint + " وضعیت: " + (verification.tokenStatus || "نامشخص") +
          "؛ HTTP " + verification.status +
          (verification.detail ? "؛ " + verification.detail : "") +
          ". اگر از Account API Token استفاده کرده‌اید، مطمئن شوید Account ID واردشده متعلق به همان حسابی است که Token در آن ساخته شده است. مقدار Token را بدون فاصله ابتدا/انتها در فیلد API Key ذخیره کنید؛ از Global API Key به‌عنوان Bearer Token استفاده نکنید.";
        return await saveResult(false, message, verification.status);
      }

      // Stage 2: use the exact account/model endpoint saved for this provider.
      // A token can be active but still lack access to this account's Workers AI.
      const url = providerEndpoint(provider.baseUrl, provider.testPath);
      const response = await fetch(url, {
        method: "GET",
        headers: {
          Authorization: "Bearer " + key,
          Accept: "application/json",
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      const payload = await readJson(response);
      const cloudflareErrors = payload?.errors || [];
      const authErrorCode = cloudflareErrors.find(
        (item) => item.code === 10000 || item.code === 9106,
      )?.code;
      const success = response.ok && payload?.success === true && Boolean(payload.result);

      if (success) {
        return await saveResult(
          true,
          "مرحله ۱ موفق: خود Token در Cloudflare فعال است. مرحله ۲ موفق: همین Token به Schema مدل " +
            provider.model + " در Account تنظیم‌شده دسترسی دارد. اکنون می‌توانید یک تصویر آزمایشی پردازش کنید.",
          response.status,
        );
      }

      if (authErrorCode === 10000 || response.status === 401 || response.status === 403) {
        const message =
          "مرحله ۱ موفق: خود Token معتبر و فعال است (" + verification.tokenType + "). بنابراین مشکل از کپی یا انقضای Token نیست. " +
          "مرحله ۲ ناموفق: این Token به مدل Workers AI در Account مشخص‌شده دسترسی ندارد. Account ID را با همان Accountی که Token به آن Scope شده تطبیق دهید و بررسی کنید Workers AI → Read و Workers AI → Edit فعال باشند. " +
          "اگر Token از نوع cfat_ است، حتماً Account API Token همان Account را استفاده کنید؛ اگر cfut_ است، مطمئن شوید User Token اجازه دسترسی به همان Account را دارد. مجوز AI Gateway به‌تنهایی کافی نیست. قبل از ساخت Token جدید، Scope و Permission توکن موجود را اصلاح کنید.";
        return await saveResult(false, message, response.status);
      }

      const detail = cloudflareErrors
        .map((item) => item.message)
        .filter(Boolean)
        .join("؛ ") || "Cloudflare پاسخ موفق برای Schema مدل برنگرداند.";
      return await saveResult(
        false,
        "Token فعال است، اما بررسی دسترسی مدل ناموفق بود (HTTP " + response.status + "): " + detail,
        response.status,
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

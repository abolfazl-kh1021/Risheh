import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import {
  decryptApiKey,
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

async function verifyCloudflareToken(token: string): Promise<{
  valid: boolean;
  status: number;
  tokenStatus?: string;
  detail: string;
}> {
  // Verify the token independently of Workers AI permissions. This separates
  // an invalid/expired secret from a valid token scoped to the wrong account
  // or missing the Workers AI permission group.
  const response = await fetch("https://api.cloudflare.com/client/v4/user/tokens/verify", {
    method: "GET",
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/json",
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  const payload = await readJson(response);
  const tokenStatus = payload?.result?.status;
  const valid = response.ok && payload?.success === true && tokenStatus === "active";
  const detail = (payload?.errors || [])
    .map((item) => item.message)
    .filter(Boolean)
    .join("؛ ")
    .slice(0, 250);
  return {
    valid,
    status: response.status,
    tokenStatus,
    detail: detail || (valid ? "Token is active." : "Cloudflare could not verify this API token."),
  };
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
      // Stage 1: verify the secret itself. Do not call the model schema with a
      // token that Cloudflare already considers inactive or invalid.
      const verification = await verifyCloudflareToken(key);
      if (!verification.valid) {
        const message =
          "مرحله ۱ از ۲ ناموفق بود: خود API Token در Cloudflare تأیید نشد. " +
          "وضعیت توکن: " + (verification.tokenStatus || "نامشخص") +
          "؛ HTTP " + verification.status +
          (verification.detail ? "؛ " + verification.detail : "") +
          ". این خطا هنوز به مجوز مدل مربوط نیست. مقدار کامل Token را بدون فاصله ابتدا/انتها در فیلد API Key ذخیره کنید و مطمئن شوید Token از نوع API Token است، منقضی یا لغو نشده و با Global API Key اشتباه گرفته نشده است.";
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
          "مرحله ۱ موفق: Token معتبر و فعال است؛ بنابراین مشکل از کپی یا انقضای Token نیست. " +
          "مرحله ۲ ناموفق: Cloudflare اجازه دسترسی به Workers AI این Account را نمی‌دهد. " +
          "دو مورد را بررسی کنید: (۱) Account ID داخل آدرس API دقیقاً متعلق به همان حسابی باشد که از آن Workers AI API Token ساخته‌اید؛ (۲) در Token همان Account، مجوزهای Workers AI → Read و Workers AI → Edit فعال باشند. " +
          "مجوز AI Gateway به‌تنهایی کافی نیست. نیازی نیست Token را دوباره بسازید، مگر اینکه این مجوزها یا Account scope قابل اصلاح نباشند.";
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

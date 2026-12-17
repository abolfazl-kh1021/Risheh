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
export const maxDuration = 20;

export async function POST(req: NextRequest) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  const body = await req.json().catch(() => null) as { studio?: string } | null;
  const studio = body?.studio === "IMAGE" || body?.studio === "THREE_D" ? body.studio as AiStudioKind : null;
  if (!studio) return NextResponse.json({ ok: false, error: "نوع استودیو معتبر نیست." }, { status: 400 });
  const provider = await getAiStudioProvider(studio);
  if (!provider) return NextResponse.json({ ok: false, error: "ابتدا تنظیمات این استودیو را ذخیره کنید." }, { status: 409 });

  const testedAt = new Date();
  try {
    const url = providerEndpoint(provider.baseUrl, provider.testPath);
    const key = decryptApiKey(provider.apiKeyEncrypted);
    const response = await fetch(url, {
      method: "GET",
      headers: { Authorization: "Bearer " + key, Accept: "application/json, text/plain, */*" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const raw = await response.text().catch(() => "");
    const payload = raw ? (() => { try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } })() : null;
    const cloudflareErrors = Array.isArray(payload?.errors) ? payload.errors as Array<{ code?: number; message?: string }> : [];
    const authErrorCode = cloudflareErrors.find((item) => item.code === 10000 || item.code === 9106)?.code;

    let success = response.ok;
    let message = success
      ? "اتصال برقرار است؛ سرویس با HTTP " + response.status + " پاسخ داد."
      : "سرویس پاسخ داد اما وضعیت HTTP " + response.status + " برگرداند.";

    // Detect Cloudflare by host as a second safeguard for records saved by an older
    // release where protocol was left as OPENAI_IMAGES_EDIT.
    const isCloudflareWorkersAI =
      provider.protocol === "CLOUDFLARE_WORKERS_AI" ||
      new URL(provider.baseUrl).hostname.toLowerCase() === "api.cloudflare.com";

    if (isCloudflareWorkersAI) {
      success = response.ok && payload?.success === true && Boolean(payload.result);
      if (success) {
        message = "اتصال Cloudflare Workers AI و دسترسی به Schema مدل " + provider.model + " تأیید شد. اکنون می‌توانید یک تصویر را پردازش کنید.";
      } else if (authErrorCode === 10000) {
        message = "Cloudflare درخواست را دریافت کرده اما مجوز توکن برای Workers AI کافی نیست (خطای 10000). از Cloudflare Dashboard → Workers AI → Use REST API → Create a Workers AI API Token یک توکن جدید بسازید؛ یا برای همان Account مجوزهای Workers AI → Read و Workers AI → Edit را به API Token اضافه کنید. مجوز AI Gateway به‌تنهایی کافی نیست. سپس کلید جدید را در همین استودیو ذخیره و دوباره تست کنید.";
      } else if (authErrorCode === 9106) {
        message = "Cloudflare توکن را معتبر نمی‌شناسد (خطای 9106). از بخش Workers AI → Use REST API یک API Token جدید بسازید و آن را در همین استودیو ذخیره کنید. مقدار توکن را در سایت یا گفتگو منتشر نکنید.";
      } else {
        const detail = cloudflareErrors.map((item) => item.message).filter(Boolean).join("؛ ") || raw.slice(0, 350).replace(/\s+/g, " ");
        message = "تست Cloudflare Workers AI ناموفق بود (HTTP " + response.status + "). " + detail;
      }
    } else if (!success) {
      const detail = raw.slice(0, 500).replace(/\s+/g, " ").trim();
      if (detail) message += " " + detail;
    }

    await db.aiStudioProvider.update({
      where: { studio },
      data: { lastTestedAt: testedAt, lastTestStatus: success ? "SUCCESS" : "FAILED", lastTestMessage: message },
    });
    return NextResponse.json({ ok: success, testedAt: testedAt.toISOString(), status: response.status, message, error: success ? undefined : message }, { status: success ? 200 : 502, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "ارتباط با API برقرار نشد.";
    await db.aiStudioProvider.update({
      where: { studio },
      data: { lastTestedAt: testedAt, lastTestStatus: "FAILED", lastTestMessage: message.slice(0, 500) },
    }).catch(() => undefined);
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}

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
    const text = (await response.text().catch(() => "")).slice(0, 500).replace(/\s+/g, " ").trim();
    const success = response.ok;
    const message = success
      ? "اتصال برقرار است؛ سرویس با HTTP " + response.status + " پاسخ داد."
      : "سرویس پاسخ داد اما وضعیت HTTP " + response.status + " برگرداند." + (text ? " " + text : "");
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

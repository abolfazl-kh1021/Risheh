import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import {
  assertSafeProviderBaseUrl,
  encryptApiKey,
  getAiStudioProvider,
  publicProvider,
  providerEndpoint,
  type AiStudioKind,
} from "@/lib/ai-studios/provider";

export const runtime = "nodejs";

function parseStudio(value: unknown): AiStudioKind | null {
  return value === "IMAGE" || value === "THREE_D" ? value : null;
}

function safePath(value: unknown, fallback: string): string {
  const path = typeof value === "string" && value.trim() ? value.trim() : fallback;
  if (!path.startsWith("/") || path.startsWith("//") || path.length > 240) {
    throw new Error("مسیر Endpoint باید یک مسیر محلی مانند /v1/models باشد.");
  }
  return path;
}

export async function GET(req: NextRequest) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  const studio = parseStudio(req.nextUrl.searchParams.get("studio"));
  if (!studio) return NextResponse.json({ ok: false, error: "نوع استودیو معتبر نیست." }, { status: 400 });
  const provider = await getAiStudioProvider(studio);
  return NextResponse.json({ ok: true, provider: publicProvider(provider) }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(req: NextRequest) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ ok: false, error: "درخواست تنظیمات معتبر نیست." }, { status: 400 });
  const studio = parseStudio(body.studio);
  if (!studio) return NextResponse.json({ ok: false, error: "نوع استودیو معتبر نیست." }, { status: 400 });

  try {
    const providerName = String(body.providerName ?? "").trim().slice(0, 100) || "سرویس هوش مصنوعی";
    const baseUrl = assertSafeProviderBaseUrl(String(body.baseUrl ?? ""));
    const model = String(body.model ?? "").trim().slice(0, 160);
    const testPath = safePath(body.testPath, studio === "IMAGE" ? "/v1/models" : "/health");
    const generatePath = safePath(body.generatePath, studio === "IMAGE" ? "/v1/images/edits" : "/v1/3d/generate");
    const protocol = studio === "IMAGE" ? "OPENAI_IMAGES_EDIT" : "CUSTOM_3D_JSON";
    if (!model) return NextResponse.json({ ok: false, error: "نام مدل را وارد کنید." }, { status: 400 });
    providerEndpoint(baseUrl, testPath);
    providerEndpoint(baseUrl, generatePath);

    const existing = await getAiStudioProvider(studio);
    const submittedKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    const apiKeyEncrypted = submittedKey ? encryptApiKey(submittedKey) : existing?.apiKeyEncrypted;
    if (!apiKeyEncrypted) {
      return NextResponse.json({ ok: false, error: "کلید API را وارد کنید." }, { status: 400 });
    }

    const provider = await db.aiStudioProvider.upsert({
      where: { studio },
      create: {
        id: randomUUID(), studio, providerName, baseUrl, model,
        apiKeyEncrypted, testPath, generatePath, protocol,
      },
      update: {
        providerName, baseUrl, model, apiKeyEncrypted, testPath, generatePath, protocol,
        lastTestStatus: null, lastTestMessage: null, lastTestedAt: null,
      },
    });
    return NextResponse.json({ ok: true, provider: publicProvider(provider), message: "تنظیمات API با موفقیت ذخیره شد." }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "ذخیره تنظیمات API ناموفق بود.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}

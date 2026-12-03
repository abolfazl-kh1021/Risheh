import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser, rateLimit } from "@/lib/session";
import { checkProduct3dEligibility } from "@/lib/3d/permissions";
import { glbSignatureOk, validateGlb } from "@/lib/3d/glb";
import { MAX_GLB_BYTES, newModelStorageKey, saveModelFile } from "@/lib/3d/storage";
import { invalidatePublicCatalog } from "@/lib/data";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Admin 3D Studio — GLB upload (the heart of the offline pipeline).
 *
 * POST /api/admin/3d-models/upload   multipart:
 *   file            .glb binary (signature-validated, ≤ 40 MB)
 *   productId       artwork to attach to
 *   productType     FRAMED_ARTWORK | FLAT_ARTWORK | DECORATIVE_PLATE | TEXTILE | POTTERY | IMPORTED
 *   generationMethod PROCEDURAL (python/risheh_3d) | IMPORTED (external GLB)
 *   width/height/depth   approximate real dimensions (cm) — informational
 *   params          JSON string of the generator parameters actually used
 *   adminNotes      optional note
 *
 * Rules enforced here (never trusted from the client):
 *  - ADMIN session required.
 *  - The product's workshop MUST hold the Silver/Gold plan (360° feature).
 *  - The uploaded file MUST be a structurally valid GLB 2.0; otherwise the
 *    record is created with status FAILED and the report is stored — nothing
 *    is ever silently accepted.
 *  - A previously PUBLISHED model is never overwritten: uploading a new file
 *    creates a NEW version row; publishing again is an explicit admin action.
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "دسترسی مدیریتی لازم است." }, { status: 403 });
  }
  if (!rateLimit(`3dupload:${user.id}`, 20, 300_000)) {
    return NextResponse.json(
      { ok: false, error: "تعداد بارگذاری‌ها بیش از حد مجاز است؛ کمی بعد تلاش کنید." },
      { status: 429 }
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "بدنه درخواست نامعتبر است." }, { status: 400 });
  }

  const file = form.get("file");
  const productId = String(form.get("productId") ?? "");
  const productType = String(form.get("productType") ?? "FRAMED_ARTWORK");
  const generationMethod = String(form.get("generationMethod") ?? "PROCEDURAL");
  const adminNotes = String(form.get("adminNotes") ?? "") || null;
  const paramsRaw = String(form.get("params") ?? "") || null;
  const width = Number(form.get("width")) || null;
  const height = Number(form.get("height")) || null;
  const depth = Number(form.get("depth")) || null;

  if (!productId) {
    return NextResponse.json({ ok: false, error: "انتخاب محصول الزامی است." }, { status: 400 });
  }
  const ALLOWED_TYPES = ["FRAMED_ARTWORK", "FLAT_ARTWORK", "DECORATIVE_PLATE", "TEXTILE", "POTTERY", "IMPORTED"];
  if (!ALLOWED_TYPES.includes(productType)) {
    return NextResponse.json({ ok: false, error: "نوع قالب هندسی نامعتبر است." }, { status: 400 });
  }
  if (!["PROCEDURAL", "IMPORTED"].includes(generationMethod)) {
    return NextResponse.json({ ok: false, error: "روش تولید نامعتبر است." }, { status: 400 });
  }

  // ---- Silver/Gold gate (server-side) ----
  const eligibility = await checkProduct3dEligibility(productId);
  if (!eligibility.ok) {
    return NextResponse.json({ ok: false, error: eligibility.error }, { status: 403 });
  }

  if (!(file instanceof File)) {
    return NextResponse.json({ ok: false, error: "فایل GLB ارسال نشده است." }, { status: 400 });
  }
  if (file.size > MAX_GLB_BYTES) {
    return NextResponse.json(
      { ok: false, error: "حجم فایل GLB بیشتر از ۴۰ مگابایت است." },
      { status: 413 }
    );
  }
  const buf = Buffer.from(await file.arrayBuffer());
  if (!glbSignatureOk(buf)) {
    return NextResponse.json(
      { ok: false, error: "فایل ارسالی امضای GLB ندارد؛ خروجی واقعی مدل‌ساز را بارگذاری کنید." },
      { status: 415 }
    );
  }

  // ---- structural validation ----
  const report = validateGlb(buf);

  // ---- versioning: never overwrite a published model ----
  const existing = await db.product3DModel.findMany({
    where: { productId },
    orderBy: { version: "desc" },
    take: 1,
  });
  const nextVersion = (existing[0]?.version ?? 0) + 1;

  const storageKey = newModelStorageKey(file.name || "model.glb");
  await saveModelFile(storageKey, buf);

  const status = report.valid ? "READY_FOR_REVIEW" : "FAILED";
  const record = await db.product3DModel.create({
    data: {
      productId,
      modelUrl: storageKey,
      generationMethod,
      productType,
      status,
      width,
      height,
      depth,
      params: paramsRaw,
      metadata: JSON.stringify({ report, uploadedBy: user.name, originalName: file.name }),
      adminNotes,
      version: nextVersion,
    },
  });

  if (!report.valid) {
    return NextResponse.json(
      {
        ok: false,
        status,
        modelId: record.id,
        error: `فایل GLB بارگذاری شد اما اعتبارسنجی ساختاری آن رد شد (وضعیت: FAILED).`,
        report,
      },
      { status: 422 }
    );
  }

  invalidatePublicCatalog();
  return NextResponse.json({
    ok: true,
    status,
    modelId: record.id,
    version: nextVersion,
    message: `نسخه ${nextVersion} با موفقیت بارگذاری و برای بازبینی آماده شد (READY_FOR_REVIEW).`,
    report,
  });
}

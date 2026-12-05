import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOURCES = [
  "https://ajax.googleapis.com/ajax/libs/model-viewer/4.0.0/model-viewer.min.js",
  "https://cdn.jsdelivr.net/npm/@google/model-viewer@4.0.0/dist/model-viewer.min.js",
];

export async function GET() {
  let lastError: unknown;

  for (const source of SOURCES) {
    try {
      const response = await fetch(source, {
        cache: "force-cache",
        signal: AbortSignal.timeout(15000),
      });

      if (!response.ok) {
        lastError = new Error("Viewer CDN returned HTTP " + response.status);
        continue;
      }

      const content = await response.arrayBuffer();
      if (content.byteLength < 100000) {
        lastError = new Error("Viewer runtime response was unexpectedly small.");
        continue;
      }

      return new Response(content, {
        status: 200,
        headers: {
          "Content-Type": "text/javascript; charset=utf-8",
          "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error) {
      lastError = error;
    }
  }

  return NextResponse.json(
    {
      ok: false,
      error:
        lastError instanceof Error
          ? lastError.message
          : "کتابخانه نمایش سه‌بعدی در دسترس نیست.",
    },
    { status: 502, headers: { "Cache-Control": "no-store" } },
  );
}

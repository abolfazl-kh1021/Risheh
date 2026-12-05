import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // 3D viewer generator reads product images from public/ inside server functions (Vercel does not bundle public/ by default).
  outputFileTracingIncludes: {
    "/api/admin/3d-models": ["./public/assets/img/**/*", "./public/uploads/**/*"],
    "/api/admin/3d-models/[id]": ["./public/assets/img/**/*", "./public/uploads/**/*"],
    "/api/admin/3d-models/[id]/html": ["./public/assets/img/**/*", "./public/uploads/**/*"],
    "/3d-viewer/[modelId]": ["./public/assets/img/**/*", "./public/uploads/**/*"],
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  images: {
    // Modern formats first, JPEG fallback handled automatically.
    formats: ["image/avif", "image/webp"],
    deviceSizes: [640, 750, 828, 1080, 1200, 1600, 1920],
    imageSizes: [48, 64, 96, 128, 192, 256, 384],
    minimumCacheTTL: 60 * 60 * 24 * 30,
  },
  compress: true, // gzip/brotli for text assets & responses (Vercel adds brotli at the edge)
  async headers() {
    return [
      {
        // Self-hosted fonts never change → immutable for a year.
        source: "/assets/fonts/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        // Optimized images are stable between releases → long cache + SWR.
        source: "/assets/img/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=2592000, stale-while-revalidate=86400",
          },
        ],
      },
      {
        // Service worker must always be revalidated so updates roll out promptly.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/manifest.webmanifest",
        headers: [
          { key: "Content-Type", value: "application/manifest+json" },
          { key: "Cache-Control", value: "public, max-age=3600" },
        ],
      },
      {
        // Web Vitals beacon must never be cached.
        source: "/api/vitals",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
    ];
  },
};

export default nextConfig;

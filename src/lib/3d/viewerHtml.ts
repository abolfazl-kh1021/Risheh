import sharp from "sharp";
import { buildTemplateGltf } from "@/lib/3d/gltf";
import type { Product3DTemplate } from "@/lib/3d/templates";

/**
 * Risheh 360° viewer file generator.
 *
 * Takes the template + the image the admin selected and produces ONE
 * self-contained HTML document in the style of `Risheh_Artwork_3D_Viewer.html`
 * (model-viewer + an embedded binary glTF with the artwork as its texture).
 * The HTML is stored on the Product3DModel row and served by
 * `/3d-viewer/[modelId]`. It can also be downloaded by the admin and opened
 * on its own.
 */

export type ViewerImageParams = {
  fit: "contain" | "cover";
  zoom: number;
  offsetX: number;
  offsetY: number;
  backgroundColor: string;
};

/** Same placement maths as the browser preview (makeTexture in Product3DViewer). */
export async function composeTexture(
  source: Buffer,
  aspect: number,
  p: ViewerImageParams,
): Promise<Buffer> {
  const width = Math.max(512, Math.min(2048, Math.round(1024 * aspect)));
  const height = Math.round(width / aspect);

  const base = sharp(source, { limitInputPixels: 80_000_000 });
  const meta = await base.metadata();
  if (!meta.width || !meta.height) throw new Error("ابعاد تصویر محصول قابل خواندن نیست.");
  const swap = (meta.orientation ?? 1) >= 5;
  const iw = swap ? meta.height : meta.width;
  const ih = swap ? meta.width : meta.height;

  const baseScale = p.fit === "cover" ? Math.max(width / iw, height / ih) : Math.min(width / iw, height / ih);
  const scale = baseScale * p.zoom;
  const dw = Math.max(1, Math.round(iw * scale));
  const dh = Math.max(1, Math.round(ih * scale));
  const left = Math.round((width - dw) / 2 + p.offsetX * width);
  const top = Math.round((height - dh) / 2 - p.offsetY * height);

  const canvas = sharp({ create: { width, height, channels: 3, background: p.backgroundColor } });

  const srcLeft = Math.max(0, -left), srcTop = Math.max(0, -top);
  const dstLeft = Math.max(0, left), dstTop = Math.max(0, top);
  const cw = Math.min(dw - srcLeft, width - dstLeft);
  const ch = Math.min(dh - srcTop, height - dstTop);

  let overlays: sharp.OverlayOptions[] = [];
  if (cw > 0 && ch > 0) {
    const resized = await sharp(source, { limitInputPixels: 80_000_000 })
      .rotate()
      .resize(dw, dh, { fit: "fill" })
      .png()
      .toBuffer();
    const visible = await sharp(resized)
      .extract({ left: srcLeft, top: srcTop, width: cw, height: ch })
      .png()
      .toBuffer();
    overlays = [{ input: visible, left: dstLeft, top: dstTop }];
  }

  return canvas.composite(overlays).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
}

const pad4 = (b: Buffer, fill = 0) => {
  const n = (4 - (b.length % 4)) % 4;
  return n ? Buffer.concat([b, Buffer.alloc(n, fill)]) : b;
};

/** Binary glTF (.glb) of the template with `jpeg` embedded as the ArtworkSurface texture. */
export function buildTemplateGlb(template: Product3DTemplate, jpeg: Buffer): Buffer {
  const gltf: any = JSON.parse(JSON.stringify(buildTemplateGltf(template)));
  for (const mesh of gltf.meshes) for (const prim of mesh.primitives) delete prim.name; // not a valid glTF primitive property
  const uri: string = gltf.buffers[0].uri;
  const geometry = Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64");

  const geometryPadded = pad4(geometry);
  const imageView = gltf.bufferViews.length;
  gltf.bufferViews.push({ buffer: 0, byteOffset: geometryPadded.length, byteLength: jpeg.length });
  gltf.images = [{ name: "artwork", bufferView: imageView, mimeType: "image/jpeg" }];

  const bin = Buffer.concat([geometryPadded, pad4(jpeg)]);
  gltf.buffers = [{ byteLength: bin.length }];

  const json = pad4(Buffer.from(JSON.stringify(gltf), "utf8"), 0x20);
  const total = 12 + 8 + json.length + 8 + bin.length;
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0); // "glTF"
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(json.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16); // JSON
  json.copy(out, 20);
  const binAt = 20 + json.length;
  out.writeUInt32LE(bin.length, binAt);
  out.writeUInt32LE(0x004e4942, binAt + 4); // BIN
  bin.copy(out, binAt + 8);
  return out;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Marker replaced by the serving route so the same-origin runtime is tried first. */
export const RUNTIME_MARKER = "/*SAME_ORIGIN_RUNTIME*/";

export type ViewerHtmlInput = {
  title: string;
  templateTitle: string;
  badge: string;
  sellerName: string;
  productId: string;
  fallbackImage: string;
  glb: Buffer;
};

export function buildViewerHtml(i: ViewerHtmlInput): string {
  const productHref = "/#/product/" + encodeURIComponent(i.productId);
  const glbUri = "data:model/gltf-binary;base64," + i.glb.toString("base64");
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex">
  <title>نمای ۳۶۰ درجه — ${esc(i.title)} | ریشه</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 14px;
      background: #f3f0e9; color: #242424; font-family: Vazirmatn, Tahoma, Arial, sans-serif; }
    main { width: min(96vw, 980px); padding: 18px; background: #fff; border: 1px solid #ded9ce;
      border-radius: 18px; box-shadow: 0 16px 50px rgba(0,0,0,.08); }
    .top { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 8px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; cursor: pointer;
      border: 1px solid #ded9ce; background: #faf8f3; color: #242424; border-radius: 10px;
      padding: 9px 14px; font: inherit; font-size: 12.5px; font-weight: 700; text-decoration: none; }
    .btn:hover { background: #f1ece0; }
    .btn.primary { background: #7a5a1e; border-color: #7a5a1e; color: #fff; }
    .btn.primary:hover { background: #6a4d19; }
    h1 { font-size: 19px; margin: 0; flex: 1; min-width: 180px; }
    .badge { font-size: 11px; background: #f4e7c5; color: #5b4311; border-radius: 999px; padding: 4px 10px; font-weight: 700; }
    p.sub { font-size: 13px; line-height: 1.9; color: #555; margin: 4px 4px 12px; }
    .stage { position: relative; border-radius: 12px; overflow: hidden;
      background: linear-gradient(145deg, #f8f7f4, #e8e4dc); }
    model-viewer { width: 100%; height: min(70vh, 660px); min-height: 400px; display: block; --poster-color: transparent; }
    .state { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 10px; text-align: center; padding: 20px; font-size: 13px; color: #444; background: rgba(248,247,244,.85); }
    .state[hidden] { display: none; }
    .state img { max-width: min(60%, 320px); max-height: 46%; border-radius: 12px; object-fit: contain; }
    .spin { width: 34px; height: 34px; border-radius: 50%; border: 3px solid #ded9ce; border-top-color: #7a5a1e; animation: s 1s linear infinite; }
    @keyframes s { to { transform: rotate(360deg); } }
    .bar { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
    .hint { margin-top: 12px; font-size: 12px; line-height: 1.9; color: #777; }
    .meta { font-size: 12px; color: #777; margin: 0 4px; }
  </style>
</head>
<body>
  <main>
    <div class="top">
      <a id="back" class="btn primary" href="${esc(productHref)}">← بازگشت به صفحه محصول</a>
      <h1>${esc(i.title)}</h1>
      <span class="badge">${esc(i.badge)}</span>
    </div>
    <p class="sub">${esc(i.templateTitle)} • کارگاه ${esc(i.sellerName)}<br>
      با ماوس یا انگشت بکشید تا اثر بچرخد؛ برای نزدیک‌شدن اسکرول یا دو انگشت را باز کنید.</p>
    <div class="stage" id="stage">
      <model-viewer id="mv" src="${glbUri}" alt="نمای ۳۶۰ درجه ${esc(i.title)}"
        camera-controls auto-rotate auto-rotate-delay="0" rotation-per-second="16deg"
        shadow-intensity="1" shadow-softness="0.8" exposure="1.05"
        camera-orbit="35deg 72deg auto" interaction-prompt="auto" touch-action="pan-y"></model-viewer>
      <div class="state" id="loading"><div class="spin"></div><span>در حال بارگذاری نمای سه‌بعدی…</span></div>
      <div class="state" id="failed" hidden>
        <img src="${esc(i.fallbackImage)}" alt="${esc(i.title)}">
        <b>نمای سه‌بعدی بارگذاری نشد</b>
        <span>اتصال اینترنت یا پشتیبانی WebGL مرورگر را بررسی کنید.</span>
        <button class="btn" type="button" onclick="location.reload()">تلاش دوباره</button>
      </div>
    </div>
    <div class="bar">
      <button class="btn" type="button" id="rotate">توقف چرخش خودکار</button>
      <button class="btn" type="button" id="reset">بازنشانی زاویه</button>
      <button class="btn" type="button" id="full">تمام‌صفحه</button>
      <a class="btn" href="${esc(productHref)}" style="margin-inline-start:auto">مشاهده و خرید این اثر</a>
    </div>
    <p class="hint">این نما یک پیش‌نمایش قالبی است: تصویر اثر روی هندسه آماده قرار گرفته و اسکن دقیق شیء فیزیکی نیست؛ پشت و کناره‌ها تقریبی‌اند.</p>
  </main>
  <noscript><p class="meta">برای مشاهده نمای سه‌بعدی جاوااسکریپت را فعال کنید.</p></noscript>
  <script>
  (function () {
    var SOURCES = [${RUNTIME_MARKER}"https://ajax.googleapis.com/ajax/libs/model-viewer/4.0.0/model-viewer.min.js","https://cdn.jsdelivr.net/npm/@google/model-viewer@4.0.0/dist/model-viewer.min.js"];
    var mv = document.getElementById("mv"), loading = document.getElementById("loading"), failed = document.getElementById("failed");
    var done = false;
    function fail() { if (done) return; done = true; loading.hidden = true; failed.hidden = false; }
    function ok() { if (done) return; done = true; loading.hidden = true; }
    mv.addEventListener("load", ok);
    mv.addEventListener("error", fail);
    var timer = setTimeout(fail, 25000);
    mv.addEventListener("load", function () { clearTimeout(timer); });

    function loadRuntime(i) {
      if (customElements.get("model-viewer")) return;
      if (i >= SOURCES.length) { fail(); return; }
      var s = document.createElement("script");
      s.type = "module"; s.src = SOURCES[i];
      s.onerror = function () { s.remove(); loadRuntime(i + 1); };
      document.head.appendChild(s);
    }
    loadRuntime(0);

    document.getElementById("rotate").addEventListener("click", function (e) {
      var on = mv.hasAttribute("auto-rotate");
      if (on) mv.removeAttribute("auto-rotate"); else mv.setAttribute("auto-rotate", "");
      e.currentTarget.textContent = on ? "شروع چرخش خودکار" : "توقف چرخش خودکار";
    });
    document.getElementById("reset").addEventListener("click", function () {
      mv.cameraOrbit = "35deg 72deg auto"; mv.fieldOfView = "auto";
      if (mv.jumpCameraToGoal) mv.jumpCameraToGoal();
    });
    document.getElementById("full").addEventListener("click", function () {
      var st = document.getElementById("stage");
      if (document.fullscreenElement) document.exitFullscreen();
      else if (st.requestFullscreen) st.requestFullscreen();
    });
    // Back = real browser history when we came from the shop, so the product page keeps its scroll/state.
    document.getElementById("back").addEventListener("click", function (e) {
      try {
        if (document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1) {
          e.preventDefault(); history.back();
        }
      } catch (_) {}
    });
  })();
  </script>
</body>
</html>`;
}

/** Full pipeline used by the admin API: image → texture → GLB → standalone HTML. */
export async function generateViewerHtml(args: {
  template: Product3DTemplate;
  imageSrc: string;
  params: ViewerImageParams;
  title: string;
  sellerName: string;
  productId: string;
  origin?: string;
}): Promise<string> {
  const { loadProductImage } = await import("@/lib/3d/imageSource"); // lazy: keeps DB deps out of pure helpers
  const source = await loadProductImage(args.imageSrc, args.origin);
  const jpeg = await composeTexture(source, args.template.textureAspectRatio, args.params);
  const glb = buildTemplateGlb(args.template, jpeg);
  return buildViewerHtml({
    title: args.title,
    templateTitle: args.template.title,
    badge: args.template.badge,
    sellerName: args.sellerName,
    productId: args.productId,
    fallbackImage: args.imageSrc,
    glb,
  });
}


export type ImageTo3DViewerHtmlInput = {
  title: string;
  sellerName: string;
  productId: string;
  fallbackImage: string;
  glbSrc: string;
  standaloneGlb?: Buffer;
  providerLabel?: string;
};

/** Viewer for an actual Image-to-3D GLB. standaloneGlb embeds the binary for HTML downloads. */
export function buildImageTo3DViewerHtml(input: ImageTo3DViewerHtmlInput): string {
  const productHref = "/#/product/" + encodeURIComponent(input.productId);
  const modelSrc = input.standaloneGlb
    ? "data:model/gltf-binary;base64," + input.standaloneGlb.toString("base64")
    : input.glbSrc;
  const title = esc(input.title);
  const seller = esc(input.sellerName);
  const providerLabel = esc(input.providerLabel || "سامانه سه‌بعدی ریشه");
  const fallback = esc(input.fallbackImage);
  const href = esc(productHref);
  const src = esc(modelSrc);
  return [
    "<!doctype html>",
    '<html lang="fa" dir="rtl"><head>',
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="robots" content="noindex"><title>نمای ۳۶۰ درجه — ' + title + ' | ریشه</title>',
    "<style>",
    "*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#f3f0e9;color:#242424;font-family:Vazirmatn,Tahoma,Arial,sans-serif;display:grid;place-items:center;padding:14px}",
    "main{width:min(96vw,1040px);background:#fff;border:1px solid #ded9ce;border-radius:20px;padding:18px;box-shadow:0 16px 50px #00000012}",
    ".top{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:10px}h1{font-size:clamp(16px,2.4vw,21px);margin:0;flex:1;min-width:180px}",
    ".btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid #ded9ce;background:#faf8f3;color:#242424;border-radius:11px;padding:9px 14px;font:inherit;font-size:12px;font-weight:700;text-decoration:none;cursor:pointer}",
    ".btn.primary{background:#7a5a1e;border-color:#7a5a1e;color:#fff}.tag{font-size:10px;background:#e8f1ed;color:#286253;border-radius:999px;padding:5px 10px;font-weight:700}",
    "p.sub{font-size:12px;line-height:2;color:#666;margin:5px 2px 12px}.stage{position:relative;min-height:430px;border-radius:14px;overflow:hidden;background:radial-gradient(circle at 50% 40%,#fff,#ebe7df)}",
    "model-viewer{display:block;width:100%;height:min(72vh,700px);min-height:430px;--poster-color:transparent}.state{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:12px;text-align:center;padding:20px;background:#f7f5f0ef;color:#4b453c;font-size:13px}",
    ".state[hidden]{display:none}.state img{max-width:min(55%,280px);max-height:34vh;object-fit:contain;border-radius:12px}.spinner{width:34px;height:34px;border-radius:50%;border:3px solid #e0d9ce;border-top-color:#7a5a1e;animation:spin 1s linear infinite}",
    "@keyframes spin{to{transform:rotate(360deg)}}.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.hint{font-size:11px;line-height:2;color:#81796c;margin:12px 3px 0}",
    "</style></head><body><main>",
    '<div class="top"><a class="btn primary" id="back" href="' + href + '">← بازگشت به محصول</a><h1>' + title + '</h1><span class="tag">بازسازی سه‌بعدی با هوش مصنوعی</span></div>',
    '<p class="sub">کارگاه ' + seller + ' • مدل از تصویر محصول بازسازی شده است.<br>با ماوس یا انگشت بکشید تا مدل بچرخد؛ برای بزرگ‌نمایی اسکرول یا دو انگشت را به‌کار ببرید.</p>',
    '<div class="stage" id="stage"><model-viewer id="model" src="' + src + '" alt="مدل سه‌بعدی ' + title + '" camera-controls auto-rotate auto-rotate-delay="0" rotation-per-second="18deg" shadow-intensity="1" shadow-softness=".8" exposure="1.05" camera-orbit="35deg 72deg auto" interaction-prompt="auto" touch-action="pan-y" loading="eager"></model-viewer>',
    '<div class="state" id="loading"><div class="spinner"></div><b>در حال بارگذاری مدل سه‌بعدی…</b><span>فایل واقعی GLB در حال دریافت است.</span></div>',
    '<div class="state" id="failed" hidden><img src="' + fallback + '" alt="' + title + '"><b>مدل سه‌بعدی بارگذاری نشد</b><span id="error">اتصال اینترنت یا دسترسی به فایل مدل را بررسی کنید.</span><button class="btn" type="button" onclick="location.reload()">تلاش دوباره</button></div></div>',
    '<div class="actions"><button class="btn" id="rotate" type="button">توقف چرخش خودکار</button><button class="btn" id="reset" type="button">بازنشانی زاویه</button><button class="btn" id="full" type="button">تمام‌صفحه</button><a class="btn" href="' + href + '">مشاهدهٔ صفحهٔ محصول</a></div>',
    '<p class="hint"><strong>' + providerLabel + '</strong> • این مدل با هوش مصنوعی و از روی یک تصویر ساخته شده است؛ بنابراین جزئیات پشت و بخش‌های پنهان کالا تخمین زده می‌شوند و لزوماً با شیء فیزیکی یکسان نیستند.</p>',
    "</main><script>",
    "(function(){var mv=document.getElementById('model'),loading=document.getElementById('loading'),failed=document.getElementById('failed'),error=document.getElementById('error');var finished=false,timer=setTimeout(function(){fail('مهلت بارگذاری مدل به پایان رسید. اتصال شبکه و دسترسی فایل را بررسی کنید.')},35000);",
    "function ok(){if(finished)return;finished=true;clearTimeout(timer);loading.hidden=true}function fail(message){if(finished)return;finished=true;clearTimeout(timer);loading.hidden=true;failed.hidden=false;if(message)error.textContent=message}",
    "mv.addEventListener('load',ok);mv.addEventListener('error',function(e){var d=e.detail||{};fail(d.sourceEvent&&d.sourceEvent.message?d.sourceEvent.message:'موتور سه‌بعدی نتوانست فایل GLB را بخواند.')});",
    "function loadViewerRuntime(i){if(customElements.get('model-viewer'))return;var sources=[];if(location.protocol!=='file:')sources.push('/api/3d-viewer/runtime');sources.push('https://ajax.googleapis.com/ajax/libs/model-viewer/4.0.0/model-viewer.min.js','https://cdn.jsdelivr.net/npm/@google/model-viewer@4.0.0/dist/model-viewer.min.js');if(i>=sources.length){fail('کتابخانهٔ نمایش سه‌بعدی بارگذاری نشد؛ اتصال اینترنت را بررسی کنید.');return}var s=document.createElement('script');s.type='module';s.src=sources[i];s.onload=function(){if(!customElements.get('model-viewer'))loadViewerRuntime(i+1)};s.onerror=function(){s.remove();loadViewerRuntime(i+1)};document.head.appendChild(s)}loadViewerRuntime(0);",
    "document.getElementById('rotate').addEventListener('click',function(e){var on=mv.hasAttribute('auto-rotate');if(on)mv.removeAttribute('auto-rotate');else mv.setAttribute('auto-rotate','');e.currentTarget.textContent=on?'شروع چرخش خودکار':'توقف چرخش خودکار'});",
    "document.getElementById('reset').addEventListener('click',function(){mv.cameraOrbit='35deg 72deg auto';mv.fieldOfView='auto';if(mv.jumpCameraToGoal)mv.jumpCameraToGoal()});",
    "document.getElementById('full').addEventListener('click',function(){var s=document.getElementById('stage');if(document.fullscreenElement)document.exitFullscreen();else if(s.requestFullscreen)s.requestFullscreen()});",
    "document.getElementById('back').addEventListener('click',function(e){try{if(document.referrer&&new URL(document.referrer).origin===location.origin&&history.length>1){e.preventDefault();history.back()}}catch(_){}});})();",
    "</script></body></html>"
  ].join("\n");
}

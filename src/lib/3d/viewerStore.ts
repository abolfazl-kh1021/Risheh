import { db } from "@/lib/db";
import { getProduct3DTemplate } from "@/lib/3d/templates";
import { generateViewerHtml, type ViewerImageParams } from "@/lib/3d/viewerHtml";

export const DEFAULT_VIEWER_PARAMS: ViewerImageParams = {
  fit: "contain", zoom: 1, offsetX: 0, offsetY: 0, backgroundColor: "#f3f0e9",
};

export function readViewerParams(raw: string | null | undefined): ViewerImageParams {
  const out = { ...DEFAULT_VIEWER_PARAMS };
  try { Object.assign(out, JSON.parse(raw || "{}")); } catch { /* keep defaults */ }
  return out;
}

/** (Re)generates and stores the standalone viewer HTML of one model row. Returns the HTML. */
export async function regenerateViewerHtml(modelId: string, origin?: string): Promise<string> {
  const model = await db.product3DModel.findUnique({
    where: { id: modelId },
    include: { product: { include: { seller: { select: { name: true, shopTitle: true } } } } },
  });
  if (!model || !model.templateId) throw new Error("نسخه سه‌بعدی پیدا نشد.");
  const template = getProduct3DTemplate(model.templateId);
  if (!template) throw new Error("قالب سه‌بعدی معتبر نیست.");
  const images = JSON.parse(model.product.images || "[]") as string[];
  const imageSrc = model.previewUrl || images[model.imageIndex];
  if (!imageSrc) throw new Error("تصویر انتخاب‌شده پیدا نشد.");

  const html = await generateViewerHtml({
    template, imageSrc,
    params: readViewerParams(model.params),
    title: model.product.title,
    sellerName: model.product.seller.shopTitle ?? model.product.seller.name,
    productId: model.productId,
    origin,
  });
  await db.product3DModel.update({ where: { id: modelId }, data: { viewerHtml: html, viewerHtmlAt: new Date() } });
  return html;
}

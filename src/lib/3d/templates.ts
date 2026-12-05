export type Product3DTemplate = {
  id: string;
  title: string;
  description: string;
  productType: "FRAMED_ARTWORK" | "FLAT_ARTWORK" | "DECORATIVE_PLATE" | "TEXTILE" | "POTTERY";
  shape: "framed" | "flat" | "medallion" | "plate" | "textile" | "pottery";
  materialName: "ArtworkSurface";
  textureAspectRatio: number;
  badge: string;
};

export const PRODUCT_3D_TEMPLATES: Product3DTemplate[] = [
  { id: "round-medallion", title: "لوح و مدالیون دایره‌ای", description: "قالب الهام‌گرفته از نمونه HTML ریشه؛ صفحه پشتی، لبه تزئینی و سطح مرکزی قابل بافت‌گذاری", productType: "DECORATIVE_PLATE", shape: "medallion", materialName: "ArtworkSurface", textureAspectRatio: 1, badge: "قالب نمونه ریشه" },
  { id: "framed-artwork", title: "تابلو و اثر قاب‌شده", description: "قاب مستطیلی با پنل فرورفته و ضخامت قابل مشاهده", productType: "FRAMED_ARTWORK", shape: "framed", materialName: "ArtworkSurface", textureAspectRatio: 0.74, badge: "مناسب تابلو" },
  { id: "flat-panel", title: "اثر تخت و پنل", description: "پنل با ضخامت کم؛ مناسب بوم و دیوارکوب تخت", productType: "FLAT_ARTWORK", shape: "flat", materialName: "ArtworkSurface", textureAspectRatio: 0.78, badge: "مناسب آثار تخت" },
  { id: "decorative-plate", title: "بشقاب تزئینی", description: "بدنه گرد با لبه برجسته و سطح مرکزی قابل جایگزینی", productType: "DECORATIVE_PLATE", shape: "plate", materialName: "ArtworkSurface", textureAspectRatio: 1, badge: "مناسب ظروف تخت" },
  { id: "textile", title: "فرش و دستبافته", description: "سطح پارچه‌ای تخت با ضخامت لبه؛ تصویر روی سطح بالایی قرار می‌گیرد", productType: "TEXTILE", shape: "textile", materialName: "ArtworkSurface", textureAspectRatio: 1.35, badge: "مناسب فرش و گلیم" },
  { id: "pottery-vase", title: "سفال و گلدان", description: "فرم حجمی گلدان با بافت تصویری روی بدنه؛ قالب نمایشی و نه اسکن دقیق شیء", productType: "POTTERY", shape: "pottery", materialName: "ArtworkSurface", textureAspectRatio: 0.72, badge: "قالب نمایشی" },
];

export function getProduct3DTemplate(id: string | null | undefined): Product3DTemplate | null {
  return PRODUCT_3D_TEMPLATES.find((template) => template.id === id) ?? null;
}

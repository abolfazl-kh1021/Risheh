import {NextRequest,NextResponse} from "next/server";
import {db} from "@/lib/db";
import {getCurrentUser} from "@/lib/session";
import {checkProduct3dEligibility} from "@/lib/3d/permissions";
import {getProduct3DTemplate} from "@/lib/3d/templates";
import {invalidatePublicCatalog} from "@/lib/data";
import {regenerateViewerHtml} from "@/lib/3d/viewerStore";
export const runtime="nodejs";
type Action="approve"|"reject"|"publish"|"unpublish"|"notes";
export async function PATCH(req:NextRequest,ctx:{params:Promise<{id:string}>}){
 const user=await getCurrentUser();if(!user||user.role!=="ADMIN")return NextResponse.json({ok:false,error:"دسترسی مدیریتی لازم است."},{status:403});
 const{id}=await ctx.params,body=await req.json().catch(()=>null) as {action?:Action;rejectionReason?:string;adminNotes?:string}|null;
 if(!body?.action)return NextResponse.json({ok:false,error:"عملیات مشخص نشده است."},{status:400});
 const model=await db.product3DModel.findUnique({where:{id}});
 if(!model||!model.templateId||!getProduct3DTemplate(model.templateId))return NextResponse.json({ok:false,error:"نسخه قالب سه‌بعدی پیدا نشد."},{status:404});
 if(body.action==="notes"){await db.product3DModel.update({where:{id},data:{adminNotes:body.adminNotes?.trim().slice(0,1000)||null}});return NextResponse.json({ok:true,message:"یادداشت مدیریت ذخیره شد.",status:model.status})}
 if(body.action==="approve"){
  if(model.status!=="READY_FOR_REVIEW")return NextResponse.json({ok:false,error:"فقط پیش‌نمایش آماده بازبینی قابل تأیید است."},{status:409});
  const eligible=await checkProduct3dEligibility(model.productId);if(!eligible.ok)return NextResponse.json({ok:false,error:eligible.error},{status:403});
  const product=await db.artwork.findUnique({where:{id:model.productId},select:{status:true}});
  if(product?.status!=="PUBLISHED")return NextResponse.json({ok:false,error:"محصول باید در فروشگاه منتشر شده باشد."},{status:409});
  await db.product3DModel.update({where:{id},data:{status:"APPROVED",approvedAt:new Date(),rejectionReason:null}});
 }else if(body.action==="publish"){
  if(model.status!=="APPROVED"&&model.status!=="PUBLISHED")return NextResponse.json({ok:false,error:"ابتدا پیش‌نمایش را تأیید کنید."},{status:409});
  const eligible=await checkProduct3dEligibility(model.productId);if(!eligible.ok)return NextResponse.json({ok:false,error:eligible.error},{status:403});
  const product=await db.artwork.findUnique({where:{id:model.productId},select:{status:true}});
  if(product?.status!=="PUBLISHED")return NextResponse.json({ok:false,error:"محصول باید در فروشگاه منتشر شده باشد."},{status:409});
  if(!model.viewerHtml){try{await regenerateViewerHtml(id,req.nextUrl.origin)}catch(e){return NextResponse.json({ok:false,error:e instanceof Error?e.message:"ساخت فایل نمای ۳۶۰ درجه ناموفق بود."},{status:422})}}
  await db.$transaction(async(tx)=>{await tx.product3DModel.updateMany({where:{productId:model.productId,status:"PUBLISHED",id:{not:id}},data:{status:"APPROVED"}});await tx.product3DModel.update({where:{id},data:{status:"PUBLISHED",publishedAt:new Date()}})});
 }else if(body.action==="unpublish"){
  if(model.status!=="PUBLISHED")return NextResponse.json({ok:false,error:"این نسخه منتشر نشده است."},{status:409});
  await db.product3DModel.update({where:{id},data:{status:"APPROVED"}});
 }else if(body.action==="reject"){
  const reason=body.rejectionReason?.trim();if(model.status!=="READY_FOR_REVIEW"&&model.status!=="APPROVED")return NextResponse.json({ok:false,error:"این وضعیت قابل رد کردن نیست."},{status:409});
  if(!reason)return NextResponse.json({ok:false,error:"برای رد کردن، ثبت دلیل الزامی است."},{status:400});
  await db.product3DModel.update({where:{id},data:{status:"REJECTED",rejectionReason:reason.slice(0,1000)}});
 }else return NextResponse.json({ok:false,error:"عملیات ناشناخته است."},{status:400});
 invalidatePublicCatalog();
 const status=body.action==="publish"?"PUBLISHED":body.action==="unpublish"||body.action==="approve"?"APPROVED":"REJECTED";
 const message=body.action==="approve"?"قالب و تصویر محصول تأیید شد؛ اکنون قابل انتشار است.":body.action==="publish"?"نمای سه‌بعدی منتشر شد و دکمه آن در صفحه محصول فعال است.":body.action==="unpublish"?"انتشار متوقف شد؛ تنظیمات و نسخه حفظ شدند.":"پیش‌نمایش رد شد و دلیل آن ثبت شد.";
 return NextResponse.json({ok:true,message,status});
}
export async function DELETE(_req:NextRequest,ctx:{params:Promise<{id:string}>}){
 const user=await getCurrentUser();if(!user||user.role!=="ADMIN")return NextResponse.json({ok:false,error:"دسترسی مدیریتی لازم است."},{status:403});
 const{id}=await ctx.params,model=await db.product3DModel.findUnique({where:{id}});
 if(!model||!model.templateId)return NextResponse.json({ok:false,error:"نسخه قالب سه‌بعدی پیدا نشد."},{status:404});
 if(model.status==="PUBLISHED"||model.status==="APPROVED")return NextResponse.json({ok:false,error:"نسخه تأییدشده یا منتشرشده حذف نمی‌شود؛ ابتدا انتشار را متوقف کنید."},{status:409});
 await db.product3DModel.delete({where:{id}});invalidatePublicCatalog();return NextResponse.json({ok:true,message:"پیش‌نمایش حذف شد."});
}

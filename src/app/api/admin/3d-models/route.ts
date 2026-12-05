import {NextRequest,NextResponse} from "next/server";
import {db} from "@/lib/db";
import {getCurrentUser} from "@/lib/session";
import {checkProduct3dEligibility} from "@/lib/3d/permissions";
import {getProduct3DTemplate} from "@/lib/3d/templates";
import {invalidatePublicCatalog} from "@/lib/data";
import {generateViewerHtml,type ViewerImageParams} from "@/lib/3d/viewerHtml";
export const runtime="nodejs";
const DEFAULT_PARAMS={fit:"contain",zoom:1,offsetX:0,offsetY:0,backgroundColor:"#f3f0e9"};
function parseParams(value:unknown){
 const v=value&&typeof value==="object"?value as Record<string,unknown>:{};
 const fit=v.fit==="cover"?"cover":"contain",zoom=Number(v.zoom??1),offsetX=Number(v.offsetX??0),offsetY=Number(v.offsetY??0);
 const backgroundColor=typeof v.backgroundColor==="string"&&/^#[0-9a-f]{6}$/i.test(v.backgroundColor)?v.backgroundColor:DEFAULT_PARAMS.backgroundColor;
 if(!Number.isFinite(zoom)||zoom<.75||zoom>1.65||!Number.isFinite(offsetX)||offsetX<-.5||offsetX>.5||!Number.isFinite(offsetY)||offsetY<-.5||offsetY>.5)return null;
 return {fit,zoom,offsetX,offsetY,backgroundColor};
}
export async function GET(req:NextRequest){
 const user=await getCurrentUser();if(!user||user.role!=="ADMIN")return NextResponse.json({ok:false,error:"دسترسی مدیریتی لازم است."},{status:403});
 const productId=req.nextUrl.searchParams.get("productId")??undefined;
 const rows=await db.product3DModel.findMany({omit:{viewerHtml:true},where:{...(productId?{productId}:{}),templateId:{not:null}},include:{product:{select:{id:true,code:true,title:true,slug:true,images:true,status:true,seller:{select:{name:true,shopTitle:true,planId:true}}}}},orderBy:[{productId:"asc"},{version:"desc"}],take:300});
 return NextResponse.json({ok:true,models:rows.map(m=>({id:m.id,productId:m.productId,templateId:m.templateId,imageIndex:m.imageIndex,previewUrl:m.previewUrl,product:{...m.product,images:JSON.parse(m.product.images||"[]") as string[],sellerName:m.product.seller.shopTitle??m.product.seller.name,sellerPlanId:m.product.seller.planId},status:m.status,productType:m.productType,params:m.params?JSON.parse(m.params):DEFAULT_PARAMS,adminNotes:m.adminNotes,rejectionReason:m.rejectionReason,version:m.version,createdAt:m.createdAt.toISOString()}))});
}
export async function POST(req:NextRequest){
 const user=await getCurrentUser();if(!user||user.role!=="ADMIN")return NextResponse.json({ok:false,error:"دسترسی مدیریتی لازم است."},{status:403});
 const body=await req.json().catch(()=>null) as {productId?:string;templateId?:string;imageIndex?:number;params?:unknown;adminNotes?:string}|null;
 if(!body?.productId||!body.templateId)return NextResponse.json({ok:false,error:"محصول و قالب سه‌بعدی را انتخاب کنید."},{status:400});
 const template=getProduct3DTemplate(body.templateId);if(!template)return NextResponse.json({ok:false,error:"قالب انتخاب‌شده معتبر نیست."},{status:400});
 const eligibility=await checkProduct3dEligibility(body.productId);if(!eligibility.ok)return NextResponse.json({ok:false,error:eligibility.error},{status:403});
 const product=await db.artwork.findUnique({where:{id:body.productId},select:{id:true,images:true,status:true}});
 if(!product||product.status!=="PUBLISHED")return NextResponse.json({ok:false,error:"فقط محصول منتشرشده قابلیت انتشار نمای سه‌بعدی دارد."},{status:409});
 const images=JSON.parse(product.images||"[]") as string[],imageIndex=Number(body.imageIndex??0);
 if(!Number.isInteger(imageIndex)||imageIndex<0||imageIndex>=images.length)return NextResponse.json({ok:false,error:"تصویر انتخاب‌شده معتبر نیست."},{status:400});
 const params=parseParams(body.params);if(!params)return NextResponse.json({ok:false,error:"تنظیمات جای‌گذاری تصویر خارج از محدوده مجاز است."},{status:400});
 const full=await db.artwork.findUnique({where:{id:product.id},select:{title:true}});
 let viewerHtml:string;
 try{viewerHtml=await generateViewerHtml({template,imageSrc:images[imageIndex],params:params as ViewerImageParams,title:full?.title??"اثر",sellerName:eligibility.sellerName,productId:product.id,origin:req.nextUrl.origin})}
 catch(e){return NextResponse.json({ok:false,error:e instanceof Error?e.message:"ساخت فایل نمای ۳۶۰ درجه ناموفق بود."},{status:422})}
 const row=await db.$transaction(async(tx)=>{
  const last=await tx.product3DModel.findFirst({where:{productId:product.id,templateId:{not:null}},orderBy:{version:"desc"},select:{version:true}});
  return tx.product3DModel.create({data:{productId:product.id,templateId:template.id,imageIndex,modelUrl:null,previewUrl:images[imageIndex],generationMethod:"TEMPLATE",productType:template.productType,status:"READY_FOR_REVIEW",params:JSON.stringify(params),metadata:JSON.stringify({templateVersion:1,templateTitle:template.title,createdBy:user.name,source:"online-template-studio"}),adminNotes:body.adminNotes?.trim().slice(0,1000)||null,viewerHtml,viewerHtmlAt:new Date(),version:(last?.version??0)+1}});
 });
 invalidatePublicCatalog();
 return NextResponse.json({ok:true,id:row.id,version:row.version,status:row.status,message:"فایل HTML نمای ۳۶۰ درجه از تصویر انتخاب‌شده ساخته شد و برای بازبینی آماده است."},{status:201});
}

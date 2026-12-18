import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { encryptApiKey, decryptApiKey, normalizeApiCredential, assertSafeProviderBaseUrl, providerEndpoint } from "@/lib/ai-studios/provider";
import { readStudioBinaryBuffer } from "@/lib/studio-binary-storage";

export const runtime = "nodejs";
export const maxDuration = 60;
const DEFAULT_BASE = "https://useknockout--api.modal.run";

async function adminOnly() {
  const user = await getCurrentUser();
  return Boolean(user && user.role === "ADMIN");
}

export async function GET() {
  if (!(await adminOnly())) return NextResponse.json({ ok:false, error:"دسترسی مدیریتی لازم است." }, { status:403 });
  const p = await db.aiStudioProvider.findUnique({ where:{ studio:"KNOCKOUT" } });
  return NextResponse.json({ ok:true, provider:p ? {
    providerName:p.providerName, baseUrl:p.baseUrl, model:p.model, testPath:p.testPath,
    generatePath:p.generatePath, hasApiKey:Boolean(p.apiKeyEncrypted),
    lastTestStatus:p.lastTestStatus, lastTestMessage:p.lastTestMessage,
  } : { providerName:"Knockout", baseUrl:DEFAULT_BASE, model:"BiRefNet", testPath:"/health", generatePath:"/replace-bg", hasApiKey:false } }, { headers:{"Cache-Control":"no-store"} });
}

export async function PUT(req:NextRequest) {
  if (!(await adminOnly())) return NextResponse.json({ ok:false, error:"دسترسی مدیریتی لازم است." }, { status:403 });
  const body = await req.json().catch(()=>null) as {baseUrl?:string; apiKey?:string; generatePath?:string}|null;
  if (!body) return NextResponse.json({ok:false,error:"اطلاعات تنظیمات معتبر نیست."},{status:400});
  try {
    const baseUrl = assertSafeProviderBaseUrl(body.baseUrl || DEFAULT_BASE);
    if (new URL(baseUrl).hostname !== "useknockout--api.modal.run") throw new Error("در این نسخه فقط میزبان رسمی Knockout پشتیبانی می‌شود.");
    const generatePath = body.generatePath || "/replace-bg";
    if (generatePath !== "/replace-bg") throw new Error("مسیر API باید /replace-bg باشد.");
    const existing = await db.aiStudioProvider.findUnique({where:{studio:"KNOCKOUT"}});
    const key = body.apiKey?.trim() ? encryptApiKey(normalizeApiCredential(body.apiKey)) : existing?.apiKeyEncrypted;
    if (!key) throw new Error("API Key را وارد کنید.");
    const p = await db.aiStudioProvider.upsert({
      where:{studio:"KNOCKOUT"},
      create:{id:randomUUID(),studio:"KNOCKOUT",providerName:"Knockout",baseUrl,model:"BiRefNet",apiKeyEncrypted:key,testPath:"/health",generatePath,protocol:"KNOCKOUT_REPLACE_BG"},
      update:{providerName:"Knockout",baseUrl,model:"BiRefNet",apiKeyEncrypted:key,testPath:"/health",generatePath,protocol:"KNOCKOUT_REPLACE_BG",lastTestStatus:null,lastTestMessage:null,lastTestedAt:null}
    });
    return NextResponse.json({ok:true,provider:{baseUrl:p.baseUrl,generatePath:p.generatePath,hasApiKey:true}});
  } catch(e) { return NextResponse.json({ok:false,error:e instanceof Error?e.message:"ذخیره تنظیمات ناموفق بود."},{status:400}); }
}

export async function POST(req:NextRequest) {
  if (!(await adminOnly())) return NextResponse.json({ok:false,error:"دسترسی مدیریتی لازم است."},{status:403});
  const body = await req.json().catch(()=>null) as {assetId?:string}|null;
  if (!body?.assetId) return NextResponse.json({ok:false,error:"ابتدا یک تصویر از صف انتخاب کنید."},{status:400});
  const provider = await db.aiStudioProvider.findUnique({where:{studio:"KNOCKOUT"}});
  if (!provider) return NextResponse.json({ok:false,error:"ابتدا تنظیمات Knockout را ذخیره کنید."},{status:409});
  try {
    const asset = await db.imageStudioAsset.findUnique({where:{id:body.assetId}});
    if (!asset?.originalFileId) return NextResponse.json({ok:false,error:"فایل اصلی تصویر پیدا نشد."},{status:404});
    const original = await db.studioBinaryAsset.findUnique({where:{id:asset.originalFileId}});
    if (!original) return NextResponse.json({ok:false,error:"فایل اصلی در فضای خصوصی ریشه پیدا نشد."},{status:404});
    const bytes = await readStudioBinaryBuffer(original);
    if (!bytes.length || bytes.length > 10*1024*1024) throw new Error("Knockout در این endpoint تصویر حداکثر ۱۰ مگابایت می‌پذیرد.");
    const meta = await sharp(bytes).metadata();
    if ((meta.width||0)>4096 || (meta.height||0)>4096) throw new Error("ابعاد تصویر باید حداکثر ۴۰۹۶×۴۰۹۶ باشد.");
    const form = new FormData();
    form.append("file",new Blob([new Uint8Array(bytes)],{type:original.contentType}),original.fileName||"product-image");
    form.append("bg_color","#FFFFFF");
    form.append("format","png");
    const upstream = await fetch(providerEndpoint(provider.baseUrl,provider.generatePath),{
      method:"POST",headers:{Authorization:"Bearer "+decryptApiKey(provider.apiKeyEncrypted),Accept:"image/png,image/jpeg"},
      body:form,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(50000)
    });
    if(!upstream.ok) {
      const detail=(await upstream.text().catch(()=>"")).slice(0,700);
      const message=upstream.status===402?"سهمیه رایگان Knockout تمام شده است.":upstream.status===401?"API Key توسط Knockout پذیرفته نشد.":upstream.status===413?"حجم یا ابعاد تصویر بیش از محدودیت Knockout است.":"Knockout با HTTP "+upstream.status+" پاسخ داد. "+detail;
      await db.aiStudioProvider.update({where:{studio:"KNOCKOUT"},data:{lastTestedAt:new Date(),lastTestStatus:"FAILED",lastTestMessage:message.slice(0,500)}});
      return NextResponse.json({ok:false,error:message},{status:502});
    }
    const type=(upstream.headers.get("content-type")||"").split(";")[0].toLowerCase();
    if(!type.startsWith("image/")) throw new Error("پاسخ Knockout فایل تصویر نبود.");
    const output=Buffer.from(await upstream.arrayBuffer());
    if(!output.length || output.length>20*1024*1024) throw new Error("حجم خروجی Knockout معتبر نیست.");
    const dataUrl="data:"+type+";base64,"+output.toString("base64");
    await db.aiStudioProvider.update({where:{studio:"KNOCKOUT"},data:{lastTestedAt:new Date(),lastTestStatus:"SUCCESS",lastTestMessage:"پردازش آزمایشی تصویر موفق بود؛ خروجی برای مقایسه به مرورگر ارسال شد."}});
    return NextResponse.json({ok:true,previewUrl:dataUrl,message:"پردازش آزمایشی موفق بود. این پیش‌نمایش مستقل است و تصویر اصلی یا صف Photoroom را تغییر نمی‌دهد.",model:upstream.headers.get("x-knockout-model"),latency:upstream.headers.get("x-knockout-latency")},{headers:{"Cache-Control":"no-store"}});
  } catch(e) {
    const message=e instanceof Error?e.message:"پردازش آزمایشی Knockout ناموفق بود.";
    await db.aiStudioProvider.update({where:{studio:"KNOCKOUT"},data:{lastTestedAt:new Date(),lastTestStatus:"FAILED",lastTestMessage:message.slice(0,500)}}).catch(()=>undefined);
    return NextResponse.json({ok:false,error:message},{status:502});
  }
}

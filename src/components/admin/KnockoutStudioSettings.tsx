"use client";
import { useEffect, useState } from "react";

type AssetOption={id:string;status:string;originalUrl:string|null;artwork:{title:string}|null;sellerName:string};
export function KnockoutStudioSettings({assets}:{assets:AssetOption[]}) {
 const [baseUrl,setBaseUrl]=useState("https://useknockout--api.modal.run");
 const [apiKey,setApiKey]=useState("");
 const [assetId,setAssetId]=useState("");
 const [saved,setSaved]=useState(false);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 const [preview,setPreview]=useState("");
 const [model,setModel]=useState("");
 useEffect(()=>{fetch("/api/admin/ai-studios/knockout",{cache:"no-store"}).then(r=>r.json()).then(j=>{if(j.ok&&j.provider){setBaseUrl(j.provider.baseUrl);setSaved(j.provider.hasApiKey);}}).catch(()=>{});},[]);
 const save=async()=>{setBusy(true);setMessage("");try{const r=await fetch("/api/admin/ai-studios/knockout",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({baseUrl,apiKey,generatePath:"/replace-bg"})});const j=await r.json();if(!r.ok||!j.ok)throw new Error(j.error||"ذخیره انجام نشد.");setSaved(true);setApiKey("");setMessage("تنظیمات Knockout با رمزنگاری ذخیره شد.");}catch(e){setMessage(e instanceof Error?e.message:"خطا در ذخیره");}finally{setBusy(false);}};
 const test=async()=>{setBusy(true);setMessage("");setPreview("");try{const r=await fetch("/api/admin/ai-studios/knockout",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({assetId})});const j=await r.json();if(!r.ok||!j.ok)throw new Error(j.error||"پردازش ناموفق بود.");setPreview(j.previewUrl);setModel(j.model||"");setMessage(j.message+(j.latency?" زمان پردازش: "+j.latency+"ms.":""));}catch(e){setMessage(e instanceof Error?e.message:"خطا در پردازش");}finally{setBusy(false);}};
 const choices=assets.filter(a=>a.originalUrl);
 return <section className="rounded-2xl border border-outline-variant/50 bg-surface-container-lowest p-4 space-y-3">
  <div><h3 className="text-sm font-bold text-primary">استودیوی آزمایشی Knockout</h3><p className="mt-1 text-[10px] leading-5 text-on-surface-variant">اتصال مستقل برای مقایسه با Photoroom؛ این تست صف، تصویر اصلی و تنظیمات Photoroom را تغییر نمی‌دهد.</p></div>
  <label className="block"><span className="mb-1 block text-[11px] font-bold">Base URL</span><input dir="ltr" className="w-full rounded-xl border border-outline-variant/60 bg-surface-container-low px-3 py-2.5 text-xs" value={baseUrl} onChange={e=>setBaseUrl(e.target.value)}/></label>
  <label className="block"><span className="mb-1 block text-[11px] font-bold">API Key (Bearer Token)</span><input dir="ltr" type="password" autoComplete="new-password" className="w-full rounded-xl border border-outline-variant/60 bg-surface-container-low px-3 py-2.5 text-xs" value={apiKey} onChange={e=>setApiKey(e.target.value)} placeholder={saved?"برای حفظ کلید ذخیره‌شده خالی بگذارید":"kno_live_..."}/></label>
  <div className="rounded-xl bg-surface-container-low p-3 text-[10px] leading-5 text-on-surface-variant"><b>Endpoint:</b> <span dir="ltr">POST /replace-bg</span><br/>ورودی multipart با فیلد file؛ پس‌زمینه #FFFFFF؛ خروجی PNG. محدودیت ورودی مستندشده: ۱۰MB و ۴۰۹۶×۴۰۹۶.</div>
  <div className="flex flex-wrap gap-2"><button disabled={busy||!baseUrl.trim()||(!saved&&!apiKey.trim())} onClick={()=>void save()} className="rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-on-primary disabled:opacity-50">{busy?"در حال انجام…":"ذخیره تنظیمات Knockout"}</button><span className="self-center text-[10px] text-outline">{saved?"کلید ذخیره شده":"کلید ذخیره نشده"}</span></div>
  <div className="border-t border-outline-variant/40 pt-3 space-y-2"><label className="block text-[11px] font-bold">تصویر صف برای آزمایش</label><select value={assetId} onChange={e=>setAssetId(e.target.value)} className="w-full rounded-xl border border-outline-variant/60 bg-surface-container-low px-3 py-2.5 text-xs"><option value="">انتخاب تصویر محصول…</option>{choices.map(a=><option key={a.id} value={a.id}>{a.artwork?.title||a.sellerName} — {a.status}</option>)}</select><button disabled={busy||!saved||!assetId} onClick={()=>void test()} className="rounded-xl border border-secondary/40 bg-secondary/5 px-4 py-2.5 text-xs font-bold text-secondary disabled:opacity-50">{busy?"در حال پردازش تصویر…":"تست واقعی Knockout با تصویر انتخاب‌شده"}</button></div>
  {message&&<p role="status" className="rounded-xl bg-surface-container-low p-3 text-xs leading-5">{message}</p>}
  {preview&&<div className="rounded-xl border border-outline-variant/50 p-3"><p className="mb-2 text-xs font-bold">خروجی آزمایشی Knockout {model?"· "+model:""}</p><div className="grid grid-cols-1 gap-3 md:grid-cols-2"><div><p className="mb-1 text-[10px]">تصویر اصلی</p>{choices.find(a=>a.id===assetId)?.originalUrl&&<img src={choices.find(a=>a.id===assetId)?.originalUrl||""} className="max-h-96 w-full rounded-lg object-contain bg-white" alt="تصویر اصلی"/>}</div><div><p className="mb-1 text-[10px]">خروجی Knockout</p><img src={preview} className="max-h-96 w-full rounded-lg object-contain bg-white" alt="خروجی Knockout"/></div></div><p className="mt-2 text-[10px] text-outline">توجه: پلن رایگان ممکن است واترمارک داشته باشد و وضوح خروجی آن محدود باشد؛ این تصویر فقط برای ارزیابی کیفیت است.</p></div>}
 </section>;
}

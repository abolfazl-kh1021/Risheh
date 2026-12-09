import {NextResponse} from "next/server";
import {getProduct3DTemplate} from "@/lib/3d/templates";
import {buildTemplateGltf} from "@/lib/3d/gltf";
export const runtime="nodejs";
export async function GET(_req:Request,ctx:{params:Promise<{templateId:string}>}){
 const{templateId}=await ctx.params,template=getProduct3DTemplate(templateId);
 if(!template)return NextResponse.json({ok:false,error:"قالب سه‌بعدی پیدا نشد."},{status:404});
 return new NextResponse(JSON.stringify(buildTemplateGltf(template)),{status:200,headers:{"Content-Type":"model/gltf+json; charset=utf-8","Cache-Control":"public, max-age=86400, stale-while-revalidate=604800","X-Content-Type-Options":"nosniff"}});
}

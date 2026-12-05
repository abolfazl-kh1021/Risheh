import {notFound} from "next/navigation";
import {db} from "@/lib/db";
import {getProduct3DTemplate} from "@/lib/3d/templates";
import {Standalone3DViewer} from "@/components/3d/Standalone3DViewer";
import type {Product3DImageParams} from "@/components/3d/Product3DViewer";
export const dynamic="force-dynamic";
export default async function Product3DPage({params}:{params:Promise<{modelId:string}>}){
 const{modelId}=await params,model=await db.product3DModel.findUnique({where:{id:modelId},include:{product:{include:{seller:{select:{planId:true}}}}}});
 if(!model||model.status!=="PUBLISHED"||!model.templateId||model.product.status!=="PUBLISHED"||model.product.seller.planId!=="gold")notFound();
 const template=getProduct3DTemplate(model.templateId),images=JSON.parse(model.product.images||"[]") as string[],imageSrc=model.previewUrl||images[model.imageIndex];
 if(!template||!imageSrc)notFound();
 const imageParams:Product3DImageParams={fit:"contain",zoom:1,offsetX:0,offsetY:0,backgroundColor:"#f3f0e9"};
 try{Object.assign(imageParams,JSON.parse(model.params||"{}"))}catch{}
 return <Standalone3DViewer templateId={template.id} imageSrc={imageSrc} imageParams={imageParams} title={model.product.title} templateTitle={template.title} productHref={"/#/product/"+model.product.id}/>;
}

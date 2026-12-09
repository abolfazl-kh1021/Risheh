"use client";
import {useCallback} from "react";
import {Product3DViewer,type Product3DImageParams} from "@/components/3d/Product3DViewer";
type Props={templateId:string;imageSrc:string;imageParams:Product3DImageParams;title:string;templateTitle:string;productHref:string};
export function Standalone3DViewer(p:Props){const back=useCallback(()=>window.location.assign(p.productHref),[p.productHref]);return <Product3DViewer templateId={p.templateId} imageSrc={p.imageSrc} imageParams={p.imageParams} title={p.title} templateTitle={p.templateTitle} onClose={back}/>;}

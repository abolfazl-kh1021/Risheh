import type { Product3DTemplate } from "@/lib/3d/templates";

type Vertex = { p: [number, number, number]; n: [number, number, number]; uv: [number, number] };
type Primitive = { name: string; material: string; vertices: Vertex[]; indices: number[] };

// A valid opaque 1x1 PNG is required: GLTFLoader decodes this placeholder before the admin texture is applied.
const PLACEHOLDER_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=";

function quad(name: string, material: string, points: [number,number,number][], normal: [number,number,number], output: Primitive[]) {
  output.push({
    name, material,
    vertices: [
      { p: points[0], n: normal, uv: [0,0] },
      { p: points[1], n: normal, uv: [1,0] },
      { p: points[2], n: normal, uv: [1,1] },
      { p: points[3], n: normal, uv: [0,1] },
    ],
    indices: [0,1,2,0,2,3],
  });
}

function box(name: string, center: [number,number,number], size: [number,number,number], material: string, output: Primitive[]) {
  const [x,y,z] = center, [w,h,d] = size;
  const x0=x-w/2, x1=x+w/2, y0=y-h/2, y1=y+h/2, z0=z-d/2, z1=z+d/2;
  quad(name+" front",material,[[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]],[0,0,1],output);
  quad(name+" back",material,[[x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0]],[0,0,-1],output);
  quad(name+" right",material,[[x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1]],[1,0,0],output);
  quad(name+" left",material,[[x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0]],[-1,0,0],output);
  quad(name+" top",material,[[x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[x0,y1,z0]],[0,1,0],output);
  quad(name+" bottom",material,[[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1]],[0,-1,0],output);
}

function plane(width: number, height: number, z: number, output: Primitive[]) {
  output.push({
    name:"ArtworkSurface", material:"ArtworkSurface",
    vertices:[
      {p:[-width/2,-height/2,z],n:[0,0,1],uv:[0,0]},
      {p:[ width/2,-height/2,z],n:[0,0,1],uv:[1,0]},
      {p:[ width/2, height/2,z],n:[0,0,1],uv:[1,1]},
      {p:[-width/2, height/2,z],n:[0,0,1],uv:[0,1]},
    ],
    indices:[0,1,2,0,2,3],
  });
}

function disc(name: string, radius: number, z: number, segments: number, material: string, output: Primitive[]) {
  const vertices: Vertex[] = [{p:[0,0,z],n:[0,0,1],uv:[0.5,0.5]}];
  const indices: number[] = [];
  for(let i=0;i<=segments;i++){
    const a=i/segments*Math.PI*2, x=Math.cos(a)*radius, y=Math.sin(a)*radius;
    vertices.push({p:[x,y,z],n:[0,0,1],uv:[0.5+x/(2*radius),0.5+y/(2*radius)]});
    if(i<segments) indices.push(0,i+1,i+2);
  }
  output.push({name,material,vertices,indices});
}

function ring(name: string, radius: number, innerRadius: number, z0: number, z1: number, segments: number, material: string, output: Primitive[]) {
  const vertices: Vertex[] = [], indices: number[] = [];
  const addQuad=(a:[number,number,number],b:[number,number,number],c:[number,number,number],d:[number,number,number],n:[number,number,number])=>{
    const k=vertices.length;
    vertices.push({p:a,n,uv:[0,0]},{p:b,n,uv:[1,0]},{p:c,n,uv:[1,1]},{p:d,n,uv:[0,1]});
    indices.push(k,k+1,k+2,k,k+2,k+3);
  };
  for(let i=0;i<segments;i++){
    const a=i/segments*Math.PI*2, b=(i+1)/segments*Math.PI*2;
    const o0:[number,number,number]=[Math.cos(a)*radius,Math.sin(a)*radius,z1];
    const o1:[number,number,number]=[Math.cos(b)*radius,Math.sin(b)*radius,z1];
    const i0:[number,number,number]=[Math.cos(a)*innerRadius,Math.sin(a)*innerRadius,z1];
    const i1:[number,number,number]=[Math.cos(b)*innerRadius,Math.sin(b)*innerRadius,z1];
    addQuad(o0,o1,i1,i0,[0,0,1]);
    addQuad([o0[0],o0[1],z0],[o1[0],o1[1],z0],o1,o0,[Math.cos((a+b)/2),Math.sin((a+b)/2),0]);
    addQuad(i1,i0,[i0[0],i0[1],z0],[i1[0],i1[1],z0],[-Math.cos((a+b)/2),-Math.sin((a+b)/2),0]);
  }
  output.push({name,material,vertices,indices});
}

function vase(output: Primitive[]) {
  const profile:[number,number][]=[[0.22,-0.62],[0.28,-0.55],[0.39,-0.25],[0.43,0.03],[0.37,0.30],[0.24,0.47],[0.22,0.58],[0.29,0.62]];
  const segments=48, vertices:Vertex[]=[], indices:number[]=[];
  for(let j=0;j<profile.length;j++){
    const [radius,y]=profile[j], prev=profile[Math.max(0,j-1)], next=profile[Math.min(profile.length-1,j+1)];
    const dr=next[0]-prev[0], dy=next[1]-prev[1];
    for(let i=0;i<=segments;i++){
      const a=i/segments*Math.PI*2, nx=Math.cos(a)*dy, ny=-dr, nz=Math.sin(a)*dy, len=Math.hypot(nx,ny,nz)||1;
      vertices.push({p:[Math.cos(a)*radius,y,Math.sin(a)*radius],n:[nx/len,ny/len,nz/len],uv:[i/segments,j/(profile.length-1)]});
      if(j<profile.length-1&&i<segments){
        const k=j*(segments+1)+i;
        indices.push(k,k+segments+2,k+1,k,k+segments+1,k+segments+2);
      }
    }
  }
  output.push({name:"Pottery vessel body",material:"ArtworkSurface",vertices,indices});
}

function buildGeometry(template: Product3DTemplate): Primitive[] {
  const result:Primitive[]=[];
  if(template.shape==="framed"){
    box("wood backing",[0,0,-0.035],[0.92,1.22,0.09],"Walnut",result); plane(0.73,1.03,0.015,result);
    box("top frame",[0,0.57,0.052],[1.02,0.12,0.11],"Gold",result);
    box("bottom frame",[0,-0.57,0.052],[1.02,0.12,0.11],"Gold",result);
    box("left frame",[-0.45,0,0.052],[0.12,1.02,0.11],"Gold",result);
    box("right frame",[0.45,0,0.052],[0.12,1.02,0.11],"Gold",result);
  } else if(template.shape==="flat"){
    box("panel backing",[0,0,-0.025],[0.92,1.16,0.08],"Walnut",result); plane(0.86,1.10,0.018,result);
  } else if(template.shape==="textile"){
    box("textile edge",[0,0,-0.02],[1.12,0.84,0.055],"ClothEdge",result); plane(1.08,0.80,0.01,result);
    box("left woven edge",[-0.59,0,0],[0.035,0.82,0.025],"Gold",result);
    box("right woven edge",[0.59,0,0],[0.035,0.82,0.025],"Gold",result);
  } else if(template.shape==="plate"){
    ring("raised plate rim",0.58,0.48,-0.055,0.035,64,"Gold",result);
    disc("plate reverse",0.58,-0.045,64,"Ceramic",result);
    disc("ArtworkSurface",0.48,0.038,64,"ArtworkSurface",result);
  } else if(template.shape==="medallion"){
    disc("backing disc",0.62,-0.065,80,"Walnut",result);
    ring("outer medallion rim",0.62,0.55,-0.05,0.025,80,"Black",result);
    ring("gold decorative rim",0.55,0.505,-0.015,0.035,80,"Gold",result);
    disc("ArtworkSurface",0.505,0.038,80,"ArtworkSurface",result);
  } else vase(result);
  return result;
}

function pad4(buffer:Buffer){const n=(4-buffer.length%4)%4;return n?Buffer.concat([buffer,Buffer.alloc(n)]):buffer}

export function buildTemplateGltf(template:Product3DTemplate) {
  const primitives=buildGeometry(template),parts:Buffer[]=[],views:Record<string,unknown>[]=[],accessors:Record<string,unknown>[]=[],byteLength=0;
  let offset=byteLength;
  const materials=[
    {name:"ArtworkSurface",pbrMetallicRoughness:{baseColorFactor:[1,1,1,1],baseColorTexture:{index:0},metallicFactor:0,roughnessFactor:0.82},doubleSided:true},
    {name:"Walnut",pbrMetallicRoughness:{baseColorFactor:[0.24,0.12,0.07,1],metallicFactor:0,roughnessFactor:0.72},doubleSided:true},
    {name:"Gold",pbrMetallicRoughness:{baseColorFactor:[0.67,0.48,0.20,1],metallicFactor:0.55,roughnessFactor:0.32},doubleSided:true},
    {name:"Black",pbrMetallicRoughness:{baseColorFactor:[0.035,0.035,0.04,1],metallicFactor:0.2,roughnessFactor:0.35},doubleSided:true},
    {name:"Ceramic",pbrMetallicRoughness:{baseColorFactor:[0.82,0.78,0.67,1],metallicFactor:0,roughnessFactor:0.42},doubleSided:true},
    {name:"ClothEdge",pbrMetallicRoughness:{baseColorFactor:[0.18,0.14,0.10,1],metallicFactor:0,roughnessFactor:0.95},doubleSided:true},
  ];
  const materialIndex=new Map(materials.map((m,i)=>[m.name,i]));
  const addView=(data:Buffer,target:number)=>{const index=views.length,padded=pad4(data);views.push({buffer:0,byteOffset:offset,byteLength:data.length,target});parts.push(padded);offset+=padded.length;return index};
  const addAccessor=(bufferView:number,componentType:number,count:number,type:string,min?:number[],max?:number[])=>{const a:Record<string,unknown>={bufferView,componentType,count,type};if(min)a.min=min;if(max)a.max=max;accessors.push(a);return accessors.length-1};

  const meshes=primitives.map((primitive)=>{
    const positions=new Float32Array(primitive.vertices.flatMap(v=>v.p));
    const normals=new Float32Array(primitive.vertices.flatMap(v=>v.n));
    // glTF's UV origin is the TOP-left of the image, the geometry above is authored bottom-up -> flip V so images are upright.
    const uvs=new Float32Array(primitive.vertices.flatMap(v=>[v.uv[0],1-v.uv[1]]));
    const indices=new Uint16Array(primitive.indices);
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<positions.length;i+=3)for(let axis=0;axis<3;axis++){min[axis]=Math.min(min[axis],positions[i+axis]);max[axis]=Math.max(max[axis],positions[i+axis])}
    const pView=addView(Buffer.from(positions.buffer),34962),nView=addView(Buffer.from(normals.buffer),34962),uvView=addView(Buffer.from(uvs.buffer),34962),iView=addView(Buffer.from(indices.buffer),34963);
    return {attributes:{POSITION:addAccessor(pView,5126,primitive.vertices.length,"VEC3",min,max),NORMAL:addAccessor(nView,5126,primitive.vertices.length,"VEC3"),TEXCOORD_0:addAccessor(uvView,5126,primitive.vertices.length,"VEC2")},indices:addAccessor(iView,5123,indices.length,"SCALAR"),material:materialIndex.get(primitive.material)??0,mode:4,name:primitive.name};
  });

  const binary=Buffer.concat(parts);
  return {
    asset:{version:"2.0",generator:"Risheh Online Template Studio"},
    scene:0,scenes:[{nodes:[0]}],nodes:[{name:template.title,mesh:0}],meshes:[{name:template.title,primitives:meshes}],
    accessors,bufferViews:views,
    buffers:[{byteLength:binary.length,uri:"data:application/octet-stream;base64,"+binary.toString("base64")}],
    images:[{name:"replaceable-product-image",uri:"data:image/png;base64,"+PLACEHOLDER_PNG}],
    samplers:[{magFilter:9729,minFilter:9987,wrapS:10497,wrapT:10497}],
    textures:[{sampler:0,source:0}],materials,
  };
}

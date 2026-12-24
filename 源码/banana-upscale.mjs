import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {rm,stat} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {catalog} from './catalog.mjs';
import {macImage,imageSize} from './media.mjs';

const exec=promisify(execFile);
const longEdge=4096;
const ffOptions={timeout:180000,maxBuffer:2*1024*1024};
const frameArgs=['-nostdin','-y','-v','error','-filter_threads','2','-filter_complex_threads','2'];
const pngArgs=['-frames:v','1','-c:v','png','-threads','2','-update','1'];

function geometry(width,height,model){
 const scale=longEdge/Math.max(width,height);
 const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
 // Only jobs submitted by the previous Pro preset can contain artificial borders.
 if(model!=='nano-banana-pro-4k-vip')return {w,h,padded:false};
 const aspect=width/height;
 const distance=r=>{const [w,h]=r.split(':').map(Number);return Math.abs(Math.log(aspect*h/w));};
 const ratio=catalog.banana.ratios.filter(r=>r.includes(':')).reduce((best,r)=>distance(r)<distance(best)?r:best);
 const [rw,rh]=ratio.split(':').map(Number);
 const units=Math.ceil(Math.max(w/rw,h/rh));
 const pw=units*rw,ph=units*rh;
 return {ratio,w,h,pw,ph,x:Math.floor((pw-w)/2),y:Math.floor((ph-h)/2),padded:Math.abs(aspect*rh/rw-1)>0.001};
}

export async function submitUpscale(ffmpeg,folder,job,refs,submit){
 // Check decodability before billing, then let auto see the exact original file.
 await imageSize(ffmpeg,path.join(folder,refs[0].node.file));
 return submit({...job,config:{...job.config,route:'banana'}},refs,folder);
}

async function render(ffmpeg,folder,sourceFile,rawFile,model){
 const source=path.join(folder,sourceFile), raw=path.join(folder,rawFile);
 const {width,height}=await imageSize(ffmpeg,source);
 const {w,h,pw,ph,x,y,padded}=geometry(width,height,model);
 const file=randomUUID()+'.png',target=path.join(folder,file);
 if(!ffmpeg){
  try{
   await macImage('fuse',source,target,raw,w,h,padded?pw:0,ph??0,x??0,y??0);
   return {file,kind:'image',size:(await stat(target)).size};
  }catch{
   await rm(target,{force:true});
   throw Error('无法合成 4K 图像，请检查原图及模型输出格式');
  }
 }
 const fit='scale='+w+':'+h+':flags=lanczos,setsar=1';
 const unpad=padded?'scale='+pw+':'+ph+',crop='+w+':'+h+':'+x+':'+y+',':'';
 // Keep the source as the base. Transfer a bounded high-frequency residual only
 // where model and source agree locally. The final alpha comes from the source.
 const add='clip(A+B-128,0,255)';
 const filters=[
  '[0:v]format=rgba,split[original][originalAlpha]',
  '[originalAlpha]alphaextract,'+fit+'[alpha]',
  '[original]format=gbrp,'+fit+',split[base][compare]',
  '[1:v]format=gbrp,'+unpad+fit+'[model]',
  "[model][compare]blend=all_expr='128+clip(A-B,-64,64)',split[delta][smooth]",
  '[smooth]gblur=sigma=1.2[low]',
  "[delta][low]blend=all_expr='128+clip((A-B)*0.8*max(0,1-abs(A-128)/32),-8,8)'[detail]",
  "[base][detail]blend=c0_expr='"+add+"':c1_expr='"+add+"':c2_expr='"+add+"'[rgb]",
  '[rgb][alpha]alphamerge,format=rgba[out]'
 ].join(';');
 try{
  await exec(ffmpeg,[...frameArgs,'-i',source,'-i',raw,'-filter_complex',filters,'-map','[out]',...pngArgs,target],ffOptions);
  return {file,kind:'image',size:(await stat(target)).size};
 }catch(error){await rm(target,{force:true});throw error;}
}

// Only one full-resolution fusion at a time; network jobs still run concurrently.
let lastRender=Promise.resolve();
export function finishUpscale(ffmpeg,folder,source,raw,model){
 const next=lastRender.then(()=>render(ffmpeg,folder,source,raw,model));
 lastRender=next.catch(()=>{});
 return next;
}

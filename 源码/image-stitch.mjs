import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {imageSize,macImage} from './media.mjs';

import {stitchLayout,stitchOptions} from './public/stitch-layout.js';
export {stitchLayout};

const exec=promisify(execFile);

async function render(ffmpeg,folder,files,options){
  const sources=files.map(file=>join(folder,file)),sizes=[];
  for(const src of sources){
    try{sizes.push(await imageSize(ffmpeg,src));}
    catch{throw Error('无法读取第 '+(sizes.length+1)+' 张图，请检查原图');}
  }
  const opts=stitchOptions(options);
  const layout=stitchLayout(sizes,opts),natural=opts.ratio==='auto';
  const file=randomUUID()+'.png',target=join(folder,file);
  try{
    if(ffmpeg){
      const filters=layout.slots.map(({w,h,crop},i)=>{
        const input=crop||{w:sizes[i].width,h:sizes[i].height};
        const clip=crop?'crop='+[crop.w,crop.h,crop.x,crop.y].join(':')+':exact=1,':'';
        const resize=w===input.w&&h===input.h?'':'scale='+w+':'+h+':flags=lanczos,';
        return '['+i+':v:0]trim=end_frame=1,setpts=PTS-STARTPTS,'+clip+resize+'format=rgba,setsar=1[t'+i+']';
      });
      const {width,height,slots}=layout;
      if(opts.layout==='strip'){
        const stack=opts.direction==='vertical'?'vstack':'hstack';
        filters.push(sources.map((_,i)=>'[t'+i+']').join('')+stack+'=inputs='+sources.length+(natural?'[out]':'[strip]'));
      }else if(natural){
        const positions=slots.map(({x,y})=>x+'_'+y).join('|');
        filters.push(slots.map((_,i)=>'[t'+i+']').join('')+'xstack=inputs='+slots.length+':layout='+positions+'[out]');
      }
      // Direct stitching bypasses the matte entirely, preserving transparent PNGs.
      if(!natural){
        filters.push('color=c=white:s='+width+'x'+height+':r=1:d=1,format=rgb24[base0]');
        const strip=opts.layout==='strip',layers=strip?[slots[0]]:slots;
        layers.forEach(({x,y},i)=>{
          const tile=strip?'strip':'t'+i;
          const end=i===layers.length-1?',format=rgb24,setsar=1[out]':'[base'+(i+1)+']';
          filters.push('[base'+i+']['+tile+']overlay=x='+x+':y='+y+':format=rgb:shortest=1'+end);
        });
      }
      await exec(ffmpeg,['-nostdin','-v','error','-filter_complex_threads','2',
        ...sources.flatMap(src=>['-threads','1','-i',src]),'-filter_complex',filters.join(';'),
        '-map','[out]','-frames:v','1','-threads','2','-c:v','png','-update','1',target],{timeout:120000});
    }else{
      await macImage('stitch',target,JSON.stringify({...layout,natural}),...sources);
    }
    const {size}=await stat(target);
    if(!size)throw Error('empty');
    return {file,size,kind:'image',mediaAspect:layout.width/layout.height};
  }catch{
    await rm(target,{force:true});
    throw Error('本机拼图失败，请检查原图格式和可用磁盘空间');
  }
}

// Serialize full-resolution composites without blocking other node types.
let tail=Promise.resolve();
export function stitchImages(ffmpeg,folder,files,options){
  const job=tail.then(()=>render(ffmpeg,folder,files,options));
  tail=job.catch(()=>{});
  return job;
}

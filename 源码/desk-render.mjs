import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,writeFile,rename,stat} from 'node:fs/promises';
import {fps,snap,span} from './public/desk-timeline.js';
const run=promisify(execFile);

// Render only the layers present between consecutive picture edits. A long timeline need not open every video simultaneously.
export async function renderDesk(exe,folder,ratio,plan,source,metadata,preview){
  if(!exe)throw Error('导出需要本机 FFmpeg');
  const sizes=preview?{'16:9':[960,540],'9:16':[540,960],'1:1':[540,540]}:{'16:9':[1280,720],'9:16':[720,1280],'1:1':[720,720]};
  const [w,h]=sizes[ratio];
  const dir=await mkdtemp(path.join(preview?path.dirname(preview.file):folder,'.roughcut-'));
  const encode=args=>run(exe,['-nostdin','-v','error','-filter_complex_threads','2',...args],{cwd:dir,timeout:1800000});
  try{
    const boundaries=[...new Set([0,plan.duration,...plan.picture.flatMap(c=>[c.time,c.finish])])].sort((a,b)=>a-b);
    const files=[];
    for(let j=1;j<boundaries.length;j++){
      if(preview&&!preview.isCurrent())throw Error('剪辑已更新');
      const from=boundaries[j-1],to=boundaries[j],duration=snap(to-from);
      const active=plan.picture.filter(c=>c.time<=from&&c.finish>from);
      const args=['-f','lavfi','-i','color=black:s='+w+'x'+h+':r='+fps+':d='+duration];
      const graph=['[0:v]format=yuv420p[base0]'];
      for(const [i,c] of active.entries()){
        const n=source(c.source),offset=snap(from-c.time);
        if(n.kind==='video')args.push('-ss',String(snap(c.start+offset)));
        if(preview)args.push('-threads','2');
        args.push('-i',path.join(folder,n.file));
        const still=n.kind==='image'?'loop=loop=-1:size=1:start=0,settb=1/25,setpts=N,':'setpts=PTS-STARTPTS,';
        graph.push('['+(i+1)+':V:0]'+still+'fps=25,scale='+w+':'+h+':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,pad='+w+':'+h+':(ow-iw)/2:(oh-ih)/2:black,tpad=stop_mode=clone:stop_duration='+duration+',format=yuv420p[layer'+i+']');
        const local='(T+'+offset+')',alpha='clip(min('+(c.fadeIn?local+'/'+c.fadeIn:1)+','+(c.fadeOut?'('+span(c)+'-'+local+')/'+c.fadeOut:1)+'),0,1)';
        if(c.fadeIn||c.fadeOut)graph.push('[base'+i+'][layer'+i+"]blend=all_expr='A+(B-A)*"+alpha+"':shortest=1[base"+(i+1)+']');
        else graph.push('[base'+i+'][layer'+i+']overlay=shortest=1[base'+(i+1)+']');
      }
      const file='part'+j+'.mp4';
      await encode([...args,'-filter_complex',graph.join(';'),'-map','[base'+active.length+']','-frames:v',String(Math.round(duration*fps)),'-an','-c:v','libx264','-crf',preview?'23':'19','-preset',preview?'ultrafast':'veryfast',...(preview?['-threads','2','-g','25']:[]),'-pix_fmt','yuv420p',file]);
      files.push("file '"+file+"'");
    }
    await writeFile(path.join(dir,'list.txt'),files.join('\n')+'\n');
    const args=['-f','concat','-safe','1','-i','list.txt','-f','lavfi','-i','anullsrc=r=48000:cl=stereo'];
    const filters=[],pads=[];
    for(const c of [...plan.picture,...plan.sounds]){
      if(!c.gain||c.time>=plan.duration)continue;
      const n=source(c.source);
      if(n.kind==='image'||(n.kind==='video'&&!(await metadata(n)).audio))continue;
      const i=pads.length,label='s'+i;
      args.push('-ss',String(c.start),'-t',String(Math.min(span(c),snap(plan.duration-c.time))),'-i',path.join(folder,n.file));
      const chain=['aresample=48000','aformat=channel_layouts=stereo','asetpts=PTS-STARTPTS','volume='+c.gain];
      if(c.audioIn)chain.push('afade=t=in:st=0:d='+c.audioIn);
      if(c.audioOut)chain.push('afade=t=out:st='+snap(span(c)-c.audioOut)+':d='+c.audioOut);
      chain.push('adelay='+Math.round(c.time*1000)+':all=1');
      filters.push('['+(i+2)+':a:0]'+chain.join(',')+'['+label+']');pads.push('['+label+']');
    }
    if(pads.length){
      const gain=preview?1/(preview.headroom??1):(plan.masterGain??1);
      filters.push('[1:a]'+pads.join('')+'amix=inputs='+(pads.length+1)+':duration=first:normalize=0,volume='+gain+'[m]');
      args.push('-filter_complex',filters.join(';'));
    }
    await encode([...args,'-map','0:v:0','-map',pads.length?'[m]':'1:a:0','-t',String(plan.duration),'-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart','film.mp4']);
    if(preview){
      if(!preview.isCurrent())throw Error('剪辑已更新');
      await rename(path.join(dir,'film.mp4'),preview.file);return;
    }
    const file=randomUUID()+'.mp4',size=(await stat(path.join(dir,'film.mp4'))).size;
    await rename(path.join(dir,'film.mp4'),path.join(folder,file));
    return {file,size,kind:'video'};
  }finally{await rm(dir,{recursive:true,force:true});}
}

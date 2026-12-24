import {createWriteStream, createReadStream} from 'node:fs';
import {access, rename, rm, stat} from 'node:fs/promises';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const run = promisify(execFile);
const imageHelper=fileURLToPath(new URL('./image-macos.js',import.meta.url));
export const nativeImages=process.platform==='darwin';
export async function macImage(action,...args){
  return (await run('/usr/bin/osascript',['-l','JavaScript',imageHelper,action,...args.map(String)],{timeout:180000})).stdout.trim();
}
export async function imageSize(ffmpeg,file){
 if(!ffmpeg)return JSON.parse(await macImage('size',file).catch(()=>{throw Error('无法读取原图，请检查文件或转为 PNG、JPEG 后再连接');}));
 // showinfo sees the decoded display orientation, including JPEG rotation metadata.
 const {stderr}=await run(ffmpeg,['-nostdin','-hide_banner','-i',file,'-map','0:v:0','-vf','showinfo','-frames:v','1','-f','null','-'],{timeout:30000,maxBuffer:2*1024*1024});
 const m=/showinfo[^\n]*\bn:\s*0\b[^\n]*\bs:(\d+)x(\d+)/i.exec(stderr);
 if(!m)throw Error('无法读取原图尺寸');
 return {width:Number(m[1]),height:Number(m[2])};
}

export const types = {png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',avif:'image/avif',mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',webm:'video/webm',mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',ogg:'audio/ogg'};
export const extOf = name => path.extname(name).slice(1).toLowerCase();
export const MAX = 2 * 1024 ** 3;
export async function storeMedia(folder, stream, ext) {
  if (!Object.hasOwn(types,ext)) throw Error('请选择支持的图片、视频或音频文件');
  const file = randomUUID()+'.'+ext, target = path.join(folder,file);
  let size=0;
  const limit = new Transform({transform(chunk,enc,done) {
    size+=chunk.length;
    done(size>MAX ? Error('单个文件上限为 2 GB') : null,chunk);
  }});
  try {
    await pipeline(stream,limit,createWriteStream(target+'.part',{flags:'wx'}));
    if (!size) throw Error('文件为空');
    await rename(target+'.part',target);
    return {file,size,kind:types[ext].split('/')[0]};
  } finally {await rm(target+'.part',{force:true});}
}

export async function sendFile(req,res,target,type,cache) {
  const {size}=await stat(target);
  const headers={'Content-Type':type,'Cache-Control':cache,'Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff'};
  let start=0,end=size-1;
  if(req.headers.range) {
    const range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if(range && (range[1] || range[2])) {
      start=range[1]?Number(range[1]):Math.max(0,size-Number(range[2]));
      end=range[1]&&range[2]?Math.min(end,Number(range[2])):end;
    } else {start=size;}
    if(start>end || start>=size){res.writeHead(416,{'Content-Range':'bytes */'+size});res.end();return;}
    headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
  }
  headers['Content-Length']=Math.max(0,end-start+1);
  res.writeHead(req.headers.range?206:200,headers);
  if(req.method==='HEAD'||!size) return res.end();
  const stream=createReadStream(target,{start,end});
  res.on('close',()=>stream.destroy());
  stream.on('error',()=>res.destroy()).pipe(res);
}

export async function findFFmpeg() {
  for (const exe of [process.env.FFMPEG,'ffmpeg','/opt/homebrew/bin/ffmpeg','/usr/local/bin/ffmpeg'].filter(Boolean)){
    try {await run(exe,['-version']);return exe;} catch {}
  }
  for (const python of ['python3','/Library/Frameworks/Python.framework/Versions/3.13/bin/python3']) try {const r=await run(python,['-c','import imageio_ffmpeg as i;print(i.get_ffmpeg_exe())']);return r.stdout.trim();} catch {}
  return null;
}
export async function durationOf(exe,input){
  if(!exe)throw Error('参考媒体时长校验需要 FFmpeg');
  const probe=await run(exe,['-hide_banner','-i',input],{timeout:15000}).catch(e=>e);
  const m=/Duration:\s*(\d+):(\d+):([\d.]+)/.exec(probe.stderr||'');
  if(!m)throw Error('无法读取参考素材时长');
  return Number(m[1])*3600+Number(m[2])*60+Number(m[3]);
}

export async function displayAspect(exe,input,kind){
  if(kind!=='image'&&kind!=='video')return undefined;
  if(exe){
    const probe=await run(exe,['-nostdin','-hide_banner','-i',input],{timeout:3500}).catch(error=>error);
    const info=probe.stderr||'';
    const stream=info.split('\n').find(line=>/Stream .*: Video:/.test(line)&&!line.includes('(attached pic)'));
    const dar=/\bDAR (\d+):(\d+)/.exec(stream||'');
    const dimensions=/,\s*(\d+)x(\d+)(?=\s|,|$)/.exec(stream||'');
    const size=dar||dimensions;
    if(size&&Number(size[1])>0&&Number(size[2])>0){
      const aspect=Number(size[1])/Number(size[2]);
      const angle=Number(/rotation of ([-\d.]+) degrees/i.exec(info)?.[1]);
      return Math.abs(Math.round(angle/90)%2)===1?1/aspect:aspect;
    }
  }
  if(kind==='image'&&nativeImages){
    try{
      const {width,height}=JSON.parse(await macImage('size',input));
      if(width>0&&height>0)return width/height;
    }catch{/* Unavailable or unsupported preview metadata. */}
  }
  return undefined;
}
export async function extractAudio(exe,folder,node){
  if(!exe)throw Error('提取音轨需要 FFmpeg');
  const file=randomUUID()+'.m4a',out=path.join(folder,file);
  try{
    await run(exe,['-nostdin','-v','error','-i',path.join(folder,node.file),'-map','0:a:0','-vn','-c:a','aac','-b:a','192k','-movflags','+faststart',out],{timeout:1800000});
    return {kind:'audio',file,size:(await stat(out)).size};
  }catch(error){
    await rm(out,{force:true});
    if(/matches no streams|does not contain any stream/i.test(error.stderr||''))throw Error('这段视频没有音轨');
    throw Error('音轨提取失败，请检查视频文件');
  }
}
export async function trimVideo(exe,folder,node,start,end) {
  if(!exe) throw Error('需要安装 FFmpeg 以裁剪视频');
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start) throw Error('请检查入点和出点');
  const input=path.join(folder,node.file);
  const probe=await run(exe,['-hide_banner','-i',input],{timeout:15000}).catch(e=>e);
  const m=/Duration:\s*(\d+):(\d+):([\d.]+)/.exec(probe.stderr);
  if(!m || end>Number(m[1])*3600+Number(m[2])*60+Number(m[3])+0.03) throw Error('出点超出视频时长');
  const file=randomUUID()+'.mp4', out=path.join(folder,file);
  try {
    await run(exe,['-nostdin','-v','error','-ss',String(start),'-i',input,'-t',String(end-start),'-map','0:v:0','-map','0:a?','-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',out],{timeout:1800000});
    return {file,kind:'video',size:(await stat(out)).size};
  } catch {await rm(out,{force:true});throw Error('裁剪失败，请确认视频能正常播放');}
}
const thumbnails=new Map();
const previewQueue=[];
let activePreviews=0;
async function acquirePreview(){
  if(activePreviews<3){activePreviews++;return;}
  await new Promise(resolve=>previewQueue.push(resolve));
}
function releasePreview(){
  const next=previewQueue.shift();
  if(next)next();else activePreviews--;
}
export async function thumbnail(exe,folder,file,small=false){
  const image=types[extOf(file)]?.startsWith('image/');
  const target=path.join(folder,file+(small?'.224.jpg':image?'.720.jpg':'.jpg'));
  try {await access(target);return target;} catch {}
  if(!exe&&!(nativeImages&&image)) throw Error('无法生成预览');
  if(!thumbnails.has(target)) thumbnails.set(target,(async()=>{
    // Share one source decode across card, generator, library and reference chips.
    // Resolve the parent before claiming a queue slot to avoid a nested wait.
    const input=small?await thumbnail(exe,folder,file):path.join(folder,file);
    const edge=small?224:720;
    const tmp=target+'.'+randomUUID()+'.tmp.jpg';
    await acquirePreview();
    try {
      // The bundled FFmpeg can extract video frames but may lack a PNG decoder.
      const ff=()=>run(exe,['-nostdin','-y','-v','error','-i',input,'-frames:v','1','-vf',
        "scale='min("+edge+",iw)':'min("+edge+",ih)':force_original_aspect_ratio=decrease",'-q:v','3',tmp],{timeout:40000});
      if(nativeImages&&(image||small)){
        try{
          await run('/usr/bin/sips',['-Z',String(edge),'-s','format','jpeg','-s','formatOptions',small?'80':'86',input,'--out',tmp],{timeout:30000});
          if(!(await stat(tmp)).size)throw Error('预览为空');
        }catch(error){if(!exe)throw error;await ff();}
      }else await ff();
      await rename(tmp,target);
      return target;
    }catch(error){
      if(small)return input; // Only the bounded preview, never the original file.
      throw error;
    }
    finally {releasePreview();await rm(tmp,{force:true});}
  })().finally(()=>thumbnails.delete(target)));
  return thumbnails.get(target);
}

// Timeline artwork is shared across desks, edits and zoom levels.
export async function deskPreview(exe,folder,file,mode){
  const wave=mode==='desk-wave',ext=wave?'png':'jpg';
  const target=path.join(folder,file+'.'+mode+'.'+ext);
  try {await access(target);return target;} catch {}
  if(!exe)throw Error('剪辑预览图需要 FFmpeg');
  if(!thumbnails.has(target))thumbnails.set(target,(async()=>{
    await acquirePreview();
    const input=path.join(folder,file),tmp=target+'.tmp.'+ext;
    try{
      const args=['-nostdin','-y','-v','error','-filter_complex_threads','1'];
      if(wave){
        args.push('-vn','-i',input,'-filter_complex','[0:a:0]aresample=8000,aformat=channel_layouts=mono,showwavespic=s=1200x40:colors=0x8cdcd8:scale=sqrt[v]');
      }else{
        const duration=await durationOf(exe,input),filters=[],tiles=[];
        for(let i=0;i<12;i++){
          const at=Math.max(0,Math.min(duration-.12,duration*(i+.5)/12));
          args.push('-threads','1','-ss',at.toFixed(3),'-i',input);
          filters.push('['+i+':V:0]trim=end_frame=1,setpts=PTS-STARTPTS,scale=96:54:force_original_aspect_ratio=decrease,pad=96:54:(ow-iw)/2:(oh-ih)/2,setsar=1[t'+i+']');
          tiles.push('[t'+i+']');
        }
        args.push('-filter_complex',filters.join(';')+';'+tiles.join('')+'hstack=inputs=12[v]');
      }
      await run(exe,[...args,'-map','[v]','-frames:v','1',tmp],{timeout:120000});
      await rename(tmp,target);
      return target;
    }finally{releasePreview();thumbnails.delete(target);await rm(tmp,{force:true});}
  })());
  return thumbnails.get(target);
}

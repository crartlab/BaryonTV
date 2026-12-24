import {execFile} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {extOf,types,storeMedia,MAX} from './media.mjs';

const run=promisify(execFile);
const helper=fileURLToPath(new URL('./clipboard-mac.js',import.meta.url));

// Only an explicit paste invokes this fallback. File paths come from the OS pasteboard.
export async function importClipboard(mediaDir,addFile){
  if(process.platform!=='darwin')return {count:0,issues:[]};
  const dir=await mkdtemp(path.join(os.tmpdir(),'ztv-paste-'));
  try{
    const {stdout}=await run('/usr/bin/osascript',['-l','JavaScript',helper,dir],{timeout:30000,maxBuffer:4*1024**2});
    const {files=[],text=''}=JSON.parse(stdout);
    let count=0,last=null;
    const issues=[];
    for(const file of files){
      const name=path.basename(file);
      try{
        if(!Object.hasOwn(types,extOf(name)))throw Error('不支持的文件格式');
        const info=await stat(file);
        if(!info.isFile()||info.size>MAX)throw Error('请选择 2 GB 以内的媒体文件');
        const media=await storeMedia(mediaDir,createReadStream(file),extOf(name));
        try{last=addFile(media,name,count);count++;}
        catch(e){await rm(path.join(mediaDir,media.file),{force:true});throw e;}
      }catch(e){issues.push(name+'：'+(e.code?'无法读取文件':e.message));}
    }
    return {count,last:last?.id,issues,text:count||files.length?'':text};
  }finally{await rm(dir,{recursive:true,force:true});}
}

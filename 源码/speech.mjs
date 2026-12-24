import {execFile} from 'node:child_process';
import {mkdtemp,writeFile,rm,stat} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import path from 'node:path';
import os from 'node:os';

const run=promisify(execFile);
export async function renderSpeech(ffmpeg,mediaDir,text){
  if(!ffmpeg||process.platform!=='darwin')throw Error('本机配音需要 macOS 和 FFmpeg');
  const dir=await mkdtemp(path.join(os.tmpdir(),'ztv-speech-'));
  const script=path.join(dir,'voice.txt'),aiff=path.join(dir,'voice.aiff');
  const file=randomUUID()+'.m4a',output=path.join(mediaDir,file);
  try{
    await writeFile(script,text,{mode:0o600});
    await run('/usr/bin/say',['-v','Tingting','-f',script,'-o',aiff],{timeout:300000});
    await run(ffmpeg,['-nostdin','-v','error','-i',aiff,'-c:a','aac','-b:a','128k','-movflags','+faststart',output],{timeout:300000});
    return {file,kind:'audio',size:(await stat(output)).size};
  }catch(e){
    await rm(output,{force:true});
    throw Error('配音失败，请检查系统中的普通话「婷婷」语音及 FFmpeg');
  }finally{await rm(dir,{recursive:true,force:true});}
}

import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Readable} from 'node:stream';
import {storeMedia} from './media.mjs';

const exec=promisify(execFile);
const endpoint='https://api.minimax.cn/v1/music_generation';
const modes=['instrumental','lyrics','auto'];

export function musicConfig(input){
  const musicMode=input.musicMode??'instrumental';
  if(!modes.includes(musicMode))throw Error('请选择纯音乐、自填歌词或自动作词');
  const lyrics=input.lyrics??'';
  if(typeof lyrics!=='string'||Array.from(lyrics).length>3500)throw Error('歌词最多 3500 个字符');
  return {musicMode,lyrics};
}

export function musicRequest(cfg,text){
  const {musicMode,lyrics}=musicConfig(cfg);
  const prompt=text.trim();
  if(!prompt&&musicMode!=='lyrics')throw Error('请描述音乐风格，或连入提示词便签');
  if(Array.from(prompt).length>2000)throw Error('合并后的音乐描述最多 2000 个字符');
  if(musicMode==='lyrics'&&!lyrics.trim())throw Error('请填写歌词，或在参数中选择自动作词');
  const body={model:cfg.model,stream:false,output_format:'hex',
    audio_setting:{sample_rate:44100,bitrate:256000,format:'mp3'},is_instrumental:musicMode==='instrumental'};
  if(prompt)body.prompt=prompt;
  if(musicMode==='lyrics')body.lyrics=lyrics.trim();
  if(musicMode==='auto')body.lyrics_optimizer=true;
  return body;
}

export async function personalKey(){
  const key=process.env.MINIMAX_API_KEY?.trim();
  if(key)return key;
  try{
    const {stdout}=await exec('/usr/bin/security',['find-generic-password','-s','com.zhongzi-vibe-arthistory.minimax.cn','-a','api','-w'],{timeout:15000});
    if(stdout.trim())return stdout.trim();
  }catch{}
  throw Error('请在工作台公告中配置个人 MiniMax API Key');
}

export async function renderMusic(folder,cfg,text){
  const body=musicRequest(cfg,text),key=await personalKey();
  const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(600000),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify(body)});
  const result=await response.json().catch(()=>null);
  const code=result?.base_resp?.status_code;
  if(!response.ok||code!==0){
    const reason=String(result?.base_resp?.status_msg||response.statusText||'响应无效').replaceAll(key,'[隐藏]').slice(0,160);
    throw Error('MiniMax 音乐生成失败（'+(code??response.status)+'）'+reason);
  }
  const hex=result.data?.audio;
  if(result.data?.status!==2||typeof hex!=='string'||!hex.length||hex.length%2||!/^[a-f\d]+$/i.test(hex))throw Error('MiniMax 返回的音乐文件不完整');
  return storeMedia(folder,Readable.from([Buffer.from(hex,'hex')]),'mp3');
}

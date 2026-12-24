import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {constants} from 'node:fs';
import {access,copyFile,mkdir,mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {timeline,fps,names} from './public/desk-timeline.js';

const run=promisify(execFile);
const uid=()=>randomUUID().toUpperCase();
const us=seconds=>Math.round(seconds*1000000);
function filename(value){
  const cleaned=String(value).normalize('NFC').replace(/[\x00-\x1f/\\:]/g,' ').replace(/^[. ]+|[. ]+$/g,'').trim();
  return Array.from(cleaned||'素材').slice(0,44).join('');
}

export async function draftLibrary(){
  const data=path.join(os.homedir(),'Movies/JianyingPro/User Data');
  let setting='';
  try{setting=await readFile(path.join(data,'Config/globalSetting'),'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
  const custom=/^currentCustomDraftPath=(.+)$/m.exec(setting)?.[1].trim();
  const root=custom||path.join(data,'Projects/com.lveditor.draft');
  if(!path.isAbsolute(root))throw Error('请先在剪映专业版设置中选择本地草稿目录');
  try{await access(root,constants.W_OK);}catch{throw Error('无法访问剪映草稿目录。请打开剪映专业版，确认草稿位置所在的磁盘已挂载。');}
  return root;
}

async function probe(ffmpeg,file,kind){
  const log=await run(ffmpeg,['-hide_banner','-i',file],{timeout:30000}).then(r=>r.stderr,e=>e.stderr||'');
  const duration=/Duration:\s*(\d+):(\d+):([\d.]+)/.exec(log);
  const video=/Stream #.*?Video:[^\n]*?\b(\d{2,5})x(\d{2,5})\b/.exec(log);
  const hasAudio=/Stream #.*Audio:/.test(log);
  if((kind==='audio'?!hasAudio:!video)||(kind!=='image'&&!duration))throw Error('无法读取媒体信息');
  return {width:Number(video?.[1]||0),height:Number(video?.[2]||0),has_audio:hasAudio,
    duration:kind==='image'?10800000000:us(Number(duration[1])*3600+Number(duration[2])*60+Number(duration[3]))};
}

function alphaFrames(c,duration){
  const a=us(c.fadeIn||0),b=us(c.fadeOut||0);
  if(!a&&!b)return [];
  const times=a+b>duration?[0,Math.round(duration*a/(a+b)),duration]:[0,a,duration-b,duration];
  return [{id:uid(),material_id:'',property_type:'KFTypeAlpha',keyframe_list:[...new Set(times)].map(time=>({
    id:uid(),curveType:'Line',graphID:'',left_control:{x:0,y:0},right_control:{x:0,y:0},time_offset:time,
    values:[Math.min(1,a?time/a:1,b?(duration-time)/b:1)]
  }))}];
}

const mediaKey=c=>c.audioOnly?'audio:'+c.source:c.source;
function buildTracks(plan,materials,sources){
  const tracks=[],numbers={picture:0,voice:0,music:0,original:0};
  for(const row of plan.rows){
    const picture=row.kind==='picture',label=row.originalFor?'独立原声 '+(++numbers.original):names[row.kind]+' '+(++numbers[row.kind]);
    const layers=[];
    // Preserve painter order even where two clips overlap on a single workbench lane.
    for(const c of row.items){
      let layer=0;
      for(let i=0;i<layers.length;i++){
        if(layers[i].some(s=>s.target_timerange.start<us(c.finish)&&s.target_timerange.start+s.target_timerange.duration>us(c.time)))layer=i+1;
      }
      const material=sources.get(mediaKey(c)),duration=us(c.end)-us(c.start);
      const segment={id:uid(),material_id:material.id,source_timerange:{start:us(c.start),duration},
        target_timerange:{start:us(c.time),duration},speed:1,volume:(c.gain??1)*plan.masterGain,
        extra_material_refs:[],visible:true,reverse:false,common_keyframes:[],keyframe_refs:[]};
      if(picture){
        segment.clip={alpha:1,rotation:0,flip:{horizontal:false,vertical:false},scale:{x:1,y:1},transform:{x:0,y:0}};
        segment.common_keyframes=alphaFrames(c,duration);
      }
      if(c.audioIn||c.audioOut){
        const fade={id:uid(),type:'audio_fade',fade_type:0,fade_in_duration:us(c.audioIn||0),fade_out_duration:us(c.audioOut||0)};
        materials.audio_fades.push(fade);segment.extra_material_refs.push(fade.id);
      }
      (layers[layer]??=[]).push(segment);
    }
    for(const [i,segments] of (layers.length?layers:[[]]).entries()){
      for(const segment of segments)segment.render_index=tracks.length;
      tracks.push({id:uid(),type:picture?'video':'audio',name:label+(i?' · '+(i+1):''),is_default_name:false,
        attribute:0,flag:0,segments:segments.sort((a,b)=>a.target_timerange.start-b.target_timerange.start)});
    }
  }
  return tracks;
}

async function timelineRequest(options){
  const helper=fileURLToPath(new URL('./jianying_timelines.py',import.meta.url));
  try{
    const response=await run('python3',[helper,JSON.stringify(options)],{timeout:180000});
    return JSON.parse(response.stdout);
  }catch(error){throw Error(error.stderr?.trim()||'剪映时间线读取或写入失败');}
}

export async function writeJianyingDraft({root,desk,source,mediaDir,ffmpeg,boardName=desk.title,stateDir=path.join(root,'.zhongzi-workbench'),requestId=randomUUID(),timelineName,lookupOnly=false}){
  if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestId))throw Error('导入编号无效');
  const name=timelineName===undefined?String(desk.title||'剪辑台').trim().slice(0,80):String(timelineName).trim();
  if(!name||name.length>80||/[\x00-\x1f]/.test(name))throw Error('请输入 1 至 80 个字符的时间线名称');
  const options={root,stateDir,board:desk.board,boardName:filename(boardName),desk:desk.id,title:name,revision:desk.cut.revision,requestId};
  const existing=await timelineRequest({...options,lookupOnly:true});
  if(lookupOnly||existing.alreadyImported)return existing;
  const plan=timeline(desk.cut);
  if(!plan.extent)throw Error('请先添加时间线片段');
  if(!ffmpeg)throw Error('导入剪映需要本机 FFmpeg 读取原始素材');
  const id=uid(),stage=await mkdtemp(path.join(root,'.zhongzi-'));
  const materials={videos:[],audios:[],audio_fades:[]},sources=new Map(),records=[];
  const now=Date.now()*1000;
  try{
    await mkdir(path.join(stage,'Resources'));
    let totalBytes=0;
    const clips=[...plan.picture,...plan.sounds];
    const used=new Set(clips.map(c=>c.source));
    const media=new Map([...clips,...(desk.inputs||[]).filter(c=>!used.has(c.source))].map(c=>[mediaKey(c),c]));
    for(const [key,{source:sourceId,audioOnly}] of media){
      const node=source(sourceId);
      if(!node.file||node.board!==desk.board||!['audio','video','image'].includes(node.kind))throw Error('剪辑引用了不可用的素材');
      const kind=audioOnly?'audio':node.kind;
      const title=filename(node.title||node.name||node.kind)+(audioOnly?' · 原声':'');
      const rel=path.join('Resources',String(records.length+1).padStart(3,'0')+' '+title+(audioOnly?'.m4a':path.extname(node.file)));
      const input=path.join(mediaDir,path.basename(node.file)),dest=path.join(stage,rel);
      let info;
      try{
        // A Jianying audio segment needs an audio material. Extract once per
        // source, at full length, so all trims retain their source timecodes.
        if(audioOnly)await run(ffmpeg,['-nostdin','-v','error','-i',input,'-map','0:a:0','-c:a','aac','-b:a','192k',dest],{timeout:180000});
        else await copyFile(input,dest,constants.COPYFILE_FICLONE);
        info=await probe(ffmpeg,dest,kind);
      }catch(e){throw Error('素材「'+title+'」处理失败：'+e.message);}
      totalBytes+=(await stat(dest)).size;
      const type=kind==='audio'?'extract_music':kind==='image'?'photo':'video';
      const m={...info,id:uid(),local_material_id:uid(),path:dest,type,name:title,material_name:title,
        category_name:'local',check_flag:kind==='audio'?1:63487};
      if(kind!=='audio'){
        m.crop={upper_left_x:0,upper_left_y:0,upper_right_x:1,upper_right_y:0,lower_left_x:0,lower_left_y:1,lower_right_x:1,lower_right_y:1};
        Object.assign(m,{crop_ratio:'free',crop_scale:1,video_algorithm:{algorithms:[]},matting:{flag:0},material_id:m.id});
      }
      materials[kind==='audio'?'audios':'videos'].push(m);sources.set(key,m);
      records.push({id:m.local_material_id,file_Path:m.path,extra_info:title,metetype:kind==='audio'?'music':type,
        duration:m.duration,width:m.width,height:m.height,create_time:Math.floor(now/1000000),import_time:Math.floor(now/1000000),
        import_time_ms:now,item_source:1,type:0,md5:'',roughcut_time_range:{start:-1,duration:-1},sub_time_range:{start:-1,duration:-1}});
    }
    const [width,height]={'16:9':[1280,720],'9:16':[720,1280],'1:1':[720,720]}[desk.cut.ratio];
    const platform={app_id:3704,app_source:'lv',app_version:'5.9.0',os:'mac'};
    const draft={id,name,version:360000,new_version:'110.0.0',fps,duration:us(plan.extent),source:'default',
      create_time:now,update_time:now,platform,last_modified_platform:platform,canvas_config:{width,height,ratio:desk.cut.ratio},
      config:{maintrack_adsorb:false,video_mute:false},materials,tracks:buildTracks(plan,materials,sources),keyframes:{},relationships:[]};
    const meta={draft_id:id,draft_name:name,draft_root_path:root,draft_fold_path:stage,draft_cover:'draft_cover.jpg',
      draft_materials:[{type:0,value:records}],draft_timeline_materials_size_:totalBytes,draft_new_version:'',
      tm_duration:draft.duration,tm_draft_create:now,tm_draft_modified:now,tm_draft_removed:0};
    for(const [file,obj] of [['draft_info.json',draft],['draft_meta_info.json',meta]]){
      await writeFile(path.join(stage,file),JSON.stringify(obj));
    }
    const first=plan.picture[0];
    if(first){
      const media=sources.get(first.source);
      const args=media.type==='photo'?[]:['-ss',String(first.start)];
      await run(ffmpeg,['-nostdin','-loglevel','error',...args,'-i',path.join(stage,'Resources',path.basename(media.path)),
        '-frames:v','1','-vf','scale=320:320:force_original_aspect_ratio=decrease',path.join(stage,'draft_cover.jpg')],{timeout:30000}).catch(()=>{});
    }
    const published=await timelineRequest({...options,stage});
    return {...published,materials:records.length,segments:plan.picture.length+plan.sounds.length};
  }finally{await rm(stage,{recursive:true,force:true});}
}

export async function openJianying(){
  try{
    await run('/usr/bin/open',['-b','com.lemon.lvpro'],{timeout:10000});
    return true;
  }catch{return false;}
}

import path from 'node:path';
import {draftLibrary,writeJianyingDraft,openJianying} from './jianying-draft.mjs';
import {rm} from 'node:fs/promises';
import {previewCache} from './preview-cache.mjs';
import {renderDesk} from './desk-render.mjs';
import {lanes,timeline,placeClips,baseKeys as tracks,deskSize,snap,maxGain} from './public/desk-timeline.js';
import {describeMedia} from './roughcut.mjs';


const frames=seconds=>Math.round(seconds*25);
const blank=()=>({revision:0,ratio:'16:9',picture:[],voice:[],music:[]});
function fail(message,status=400){throw Object.assign(new Error(message),{status});}
function bounded(value,min,max,label){
  if (!Number.isFinite(value)||value<min||value>max) fail(label+'超出范围');
  return value;
}
function defaultTrack(node){
  if(node.kind!=='audio')return 'picture';
  if(node.stem==='人声')return 'voice';
  return ['music','suno','suno-extend','suno-separate'].includes(node.config?.route)?'music':'voice';
}
function inputs(cut){
  return [...new Set(lanes(cut).flatMap(l=>l.clips.map(c=>c.source)))].map(source=>({source}));
}

export function editDesks({mediaDir,ffmpeg,get,list,add,patch,boardTitle}){
  const probes=new Map(), jobs=new Map();
  async function metadata(node){
    if(node.kind==='image')return {duration:3,audio:false};
    if(!probes.has(node.file)){
      if(probes.size>=512)probes.delete(probes.keys().next().value);
      const promise=describeMedia(ffmpeg,path.join(mediaDir,node.file),node.kind).catch(error=>{probes.delete(node.file);throw error;});
      probes.set(node.file,promise);
    }
    return probes.get(node.file);
  }
  function source(board,id,deskId){
    const node=get(String(id));
    if(node.board!==board||!node.file||!['image','audio','video'].includes(node.kind))fail('请选择本画布中已就绪的视频、图片或音频');
    if(deskId){
      const pending=[node],seen=new Set();
      while(pending.length){
        const n=pending.pop();
        if(n.id===deskId)fail('成片不能接回自己的上游剪辑台');
        if(seen.has(n.id))continue;
        seen.add(n.id);
        if(n.parent)pending.push(get(n.parent));
        for(const edge of n.inputs||[])pending.push(get(edge.source));
      }
    }
    return node;
  }
  function current(id,revision){
    const node=get(id);
    if(node.kind!=='desk')fail('请选择剪辑台');
    if(revision!==node.cut.revision)fail('剪辑台已在其他窗口更新，请重新打开',409);
    return node;
  }
  async function entry(board,id,track,raw,deskId){
    const node=source(board,id,deskId);
    const audioOnly=raw.audioOnly===true,detached=raw.detached===true;
    const valid=track==='picture'
      ? node.kind!=='audio'&&!audioOnly&&(!detached||node.kind==='video')
      : !detached&&(audioOnly?node.kind==='video':node.kind==='audio');
    if(!tracks.includes(track)||!valid)fail('素材与轨道类型不匹配');
    const meta=await metadata(node);
    if(audioOnly&&!meta.audio)fail('该素材没有可分离的原声');
    const image=node.kind==='image';
    const limit=image?3600:Math.floor((meta.duration+.00001)*25)/25;
    const start=frames(bounded(raw.start??0,0,limit,'入点'))/25;
    const end=frames(bounded(raw.end??(image?3:limit),0,limit,'出点'))/25;
    if(end<=start)fail('每段素材至少保留一帧');
    const result={source:id,start,end,limit,gain:bounded(raw.gain??(track==='music'?.35:1),0,maxGain,'音量')};
    if(audioOnly)result.audioOnly=true;
    else if(node.kind==='video')result.hasOriginalAudio=meta.audio;
    if(detached){result.detached=true;result.gain=0;}
    for(const field of [...(detached?[]:['audioIn','audioOut']),...(track==='picture'?['fadeIn','fadeOut']:[])]){
      const value=snap(bounded(raw[field]??0,0,snap(end-start),field));
      if(value)result[field]=value;
    }
    if((result.audioIn||0)+(result.audioOut||0)>end-start+.00001)fail('声音淡化时间超过片段长度');
    if(track!=='picture'||raw.at!=null)result.at=frames(bounded(raw.at??0,0,86400,'时间线位置'))/25;
    return result;
  }
  function bounds(cut){
    const rows=lanes(cut);
    const sounds=rows.filter(l=>l.kind!=='picture').flatMap(l=>l.clips);
    const originals=sounds.filter(c=>c?.audioOnly===true).length;
    if(rows.filter(l=>l.kind==='picture').reduce((n,l)=>n+l.clips.length,0)>300||originals>300||sounds.length-originals>100)fail('单台最多 300 个镜头、300 段分离原声和 100 段其他声音');
  }
  async function create(board,data,dimensions={},commit=fn=>fn()){
    const cut=blank();
    if(!Array.isArray(data.sources??[]))fail('素材列表无效');
    for(const id of new Set(data.sources??[])){
      const track=defaultTrack(get(id));
      const at=cut[track].reduce((sum,c)=>snap(sum+c.end-c.start),0);
      cut[track].push(await entry(board,id,track,{at},null));
      bounds(cut);
    }
    for(const edge of inputs(cut))source(board,edge.source);
    return commit(()=>add(board,{kind:'desk',title:String(data.title||'剪辑台').trim().slice(0,160)||'剪辑台',cut,inputs:inputs(cut),...dimensions,x:data.x,y:data.y}));
  }
  async function connect(id,data,commit=fn=>fn()){
    const n=current(id,data.revision);
    const track=data.track??defaultTrack(get(data.source));
    const row=timeline(n.cut).rows.find(l=>l.id===track);
    if(!row)fail('未知轨道');
    if(row.clips.some(c=>c.source===data.source))return n;
    const at=row.items.reduce((last,c)=>Math.max(last,c.finish),0);
    const clip=await entry(n.board,data.source,row.kind,{at},id);
    current(id,data.revision);source(n.board,clip.source,id);
    const cut=placeClips(structuredClone(n.cut));
    lanes(cut).find(l=>l.id===track).clips.push(clip);cut.revision++;
    bounds(cut);
    return commit(()=>patch(id,{cut,inputs:inputs(cut)}));
  }
  async function save(id,data){
    const n=current(id,data.revision);
    if(!['16:9','9:16','1:1'].includes(data.ratio)||!tracks.every(k=>Array.isArray(data[k])))fail('时间线格式无效');
    const extra=data.lanes??n.cut.lanes??[];
    if(!Array.isArray(extra)||extra.length>60)fail('附加轨道最多 60 条');
    const seen=new Set(tracks);
    for(const l of extra){
      if(!l||typeof l.id!=='string'||!/^lane-[\w-]{1,60}$/.test(l.id)||seen.has(l.id)||!tracks.includes(l.kind)||!Array.isArray(l.clips))fail('附加轨道格式无效');
      seen.add(l.id);
    }
    const incoming={...data,lanes:extra};
    bounds(incoming);
    const cut={...blank(),revision:data.revision,ratio:data.ratio};
    const masterGain=bounded(data.masterGain===undefined?(n.cut.masterGain??1):data.masterGain,0,maxGain,'总音量');
    if(masterGain!==1)cut.masterGain=masterGain;
    const linked=data.linkedTracks??n.cut.linkedTracks?.filter(id=>seen.has(id))??[];
    if(!Array.isArray(linked)||linked.length>seen.size||linked.some(id=>!seen.has(id)))fail('片段联动轨道无效');
    if(linked.length)cut.linkedTracks=[...new Set(linked)];
    if(extra.length)cut.lanes=extra.map(({id,kind,originalFor})=>{
      const lane={id,kind,clips:[]};
      if(kind==='voice'&&(originalFor==='picture'||extra.some(l=>l.id===originalFor&&l.kind==='picture')))lane.originalFor=originalFor;
      return lane;
    });
    for(const row of lanes(incoming)){
      const dest=lanes(cut).find(l=>l.id===row.id).clips;
      for(const clip of row.clips){
        if(!clip||typeof clip.source!=='string')fail('片段缺少来源');
        const raw={...clip,at:clip.at??(row.id==='picture'?undefined:0)};
        dest.push(await entry(n.board,clip.source,row.kind,raw,id));
      }
    }
    placeClips(cut);
    current(id,data.revision);
    for(const edge of inputs(cut))source(n.board,edge.source,id);
    const title=String(data.title??n.title).trim().slice(0,160);
    if(!title)fail('请输入剪辑台名称');
    if(title===n.title&&JSON.stringify(cut)===JSON.stringify(n.cut))return get(id);
    cut.revision++;
    return patch(id,{title,cut,inputs:inputs(cut)});
  }
  async function output(id,revision){
    const n=current(id,revision),cut=n.cut,key=id+'/'+revision;
    const plan=timeline(cut);
    if(!plan.duration)fail('请先添加片段');
    const existing=list(n.board).find(v=>v.parent===id&&v.cutRevision===revision);
    if(existing)return existing;
    if(jobs.has(key))return jobs.get(key);
    const job=(async()=>{
      const sources=new Map(inputs(cut).map(e=>[e.source,get(e.source)]));
      const media=await renderDesk(ffmpeg,mediaDir,cut.ratio,plan,id=>sources.get(id),metadata);
      try{
        const desk=get(id),nodes=list(desk.board),x=desk.x+(desk.width||deskSize.width)+80;
        let y=desk.y;
        while(nodes.some(v=>Math.abs(v.x-x)<360&&Math.abs(v.y-y)<455))y+=465;
        return add(desk.board,{...media,x,y,ratio:cut.ratio,parent:id,cutRevision:revision,title:desk.title+' · 成片 v'+revision});
      }catch(error){await rm(path.join(mediaDir,media.file),{force:true});throw error;}
    })().finally(()=>jobs.delete(key));
    jobs.set(key,job);
    return job;
  }
  const transfers=new Map();
  async function toJianying(id,revision,{requestId,timelineName,lookupOnly=false}={}){
    const desk=current(id,revision),key=id+'/'+revision+'/'+(lookupOnly?'lookup':requestId??'');
    if(process.platform!=='darwin')fail('导入剪映需要 macOS 本机服务');
    if(transfers.has(key))return transfers.get(key);
    const job=(async()=>{
      const root=await draftLibrary();
      const draft=await writeJianyingDraft({root,desk,source:get,mediaDir,ffmpeg,boardName:boardTitle(desk.board),
        stateDir:path.join(path.dirname(mediaDir),'jianying-boards'),requestId,timelineName,lookupOnly});
      return {...draft,opened:!lookupOnly&&!draft.alreadyImported&&await openJianying()};
    })().finally(()=>transfers.delete(key));
    transfers.set(key,job);
    return job;
  }
  async function originalAudio(id){
    const desk=get(id);
    if(desk.kind!=='desk')fail('请选择剪辑台');
    const result={};
    const clips=timeline(desk.cut).picture;
    for(const sourceId of new Set(clips.map(c=>c.source))){
      const node=get(sourceId);
      if(node.kind!=='video')continue;
      try{result[sourceId]=(await metadata(node)).audio;}catch{/* Unavailable media remains unknown. */}
    }
    return result;
  }
  const previews=previewCache({mediaDir,ffmpeg,metadata});
  async function preview(id,revision,cachedOnly){
    const desk=current(id,revision),plan=timeline(desk.cut);
    if(!plan.duration||!ffmpeg)fail('当前剪辑台无法准备连续预览');
    const sources=new Map(inputs(desk.cut).map(({source})=>[source,get(source)]));
    // Changing the master fader leaves the cached, pre-fader mix intact.
    const content=cut=>JSON.stringify([cut.ratio,cut.picture,cut.voice,cut.music,cut.lanes,cut.linkedTracks]);
    const original=content(desk.cut);
    return previews.prepare(desk,plan,sources,()=>{
      const cut=get(id).cut;
      return cut.revision===revision||content(cut)===original;
    },cachedOnly);
  }
  function prune(node,ids){
    const cut=placeClips(structuredClone(node.cut));cut.revision++;
    for(const track of tracks)cut[track]=cut[track].filter(c=>!ids.has(c.source));
    if(cut.lanes)cut.lanes=cut.lanes.map(l=>({...l,clips:l.clips.filter(c=>!ids.has(c.source))}));
    return {cut:placeClips(cut),inputs:inputs(cut)};
  }
  return {create,save,connect,output,toJianying,prune,entry,originalAudio,preview,previewFile:previews.fileFor};
}

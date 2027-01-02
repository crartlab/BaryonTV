import {compared,evaVideo,videoQuote} from './public/video-rates.js';
import {latestOutput,outputPosition} from './public/output-layout.js';
import http from 'node:http';
import {workspaceFolder,getDefaultRoot,projectFolders,python,revealPath} from './workspace-folders.mjs';
import {projectArchive} from './project-archive.mjs';
import {videoPrompt,videoPromptBody} from './public/video-prompt.js';
import {noteLimits} from './public/note-size.js';
import {execFile,spawn,spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {canvasHistory} from './canvas-history.mjs';
import {closeSync,createReadStream,createWriteStream,openSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdir,mkdtemp,rm,readFile} from 'node:fs/promises';
import {boardPackager} from './board-package.mjs';
import {cinemaSkills, composeVideoPrompt, defaultFramePrompt} from './public/cinema-skills.js';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {extOf,types,MAX,storeMedia,sendFile,findFFmpeg,nativeImages,durationOf,displayAspect,thumbnail,deskPreview,trimVideo,extractAudio} from './media.mjs';
import {importClipboard} from './clipboard.mjs';
import {listOpenAudioSources,searchOpenAudio,downloadOpenAudioToMedia,streamOpenAudio} from './open-audio.mjs';
import {renderSpeech} from './speech.mjs';
import {deskSize,lanes} from './public/desk-timeline.js';
import {editDesks} from './edit-desk.mjs';
import {roughCuts} from './roughcut.mjs';
import {finishes,resolveFinish} from './public/node-finish.js';
import * as eva from './eva.mjs';
import {vibeStore} from './vibe.mjs';
import {promptHistory} from './prompt-history.mjs';
import * as grs from './grs.mjs';
import * as happywan from './happywan.mjs';
import {catalog,config,validateInputs,visibleCatalog,readNode} from './catalog.mjs';
import {stitchImages} from './image-stitch.mjs';
import {submitUpscale,finishUpscale} from './banana-upscale.mjs';
import {Readable} from 'node:stream';

const root=path.dirname(fileURLToPath(import.meta.url));
const dataDir=process.env.ZTV_DATA || path.join(os.homedir(),'Library/Application Support/重子TV');
const predecessor=Number(process.env.ZTV_RESTART_FROM);
delete process.env.ZTV_RESTART_FROM;
if(Number.isInteger(predecessor)&&predecessor>1){
  for(let attempt=0;;attempt++){
    try{process.kill(predecessor,0);}catch(error){if(error.code==='ESRCH')break;throw error;}
    // A macOS launcher may defer waitpid after the old service has released its socket.
    // Signal 0 still sees this PID. Match canvas.py and treat a zombie as exited.
    if(process.platform==='darwin'&&attempt%10===5){
      const status=spawnSync('/bin/ps',['-p',String(predecessor),'-o','stat='],{encoding:'utf8',timeout:1500});
      if(status.stdout?.trim().startsWith('Z'))break;
    }
    await delay(100);
  }
}
const buildInfo=await readFile(path.join(root,'VERSION.json'),'utf8')
  .catch(error=>{if(error.code!=='ENOENT')throw error;return readFile(path.join(root,'..','VERSION.json'),'utf8');})
  .then(source=>{const {version,build}=JSON.parse(source);return {version,build};})
  .catch(error=>{if(error.code!=='ENOENT')throw error;return {};});
const mediaDir=path.join(dataDir,'media');
await mkdir(mediaDir,{recursive:true,mode:0o700});
const db=new DatabaseSync(path.join(dataDir,'canvas.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS boards(id TEXT PRIMARY KEY,title TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS nodes(id TEXT PRIMARY KEY,board TEXT NOT NULL REFERENCES boards(id),body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS output_counters(generator TEXT PRIMARY KEY REFERENCES nodes(id) ON DELETE CASCADE, last_number INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS board_mj_styles(board TEXT PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE, sref TEXT NOT NULL, sw INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS board_prompt_rules(board TEXT PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE, suffix TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS nodes_board ON nodes(board);`);
const port=Number(process.env.ZTV_PORT||47831), ffmpeg=await findFFmpeg();
const imageUpscale=Boolean(ffmpeg||nativeImages);
function fail(message,status=400){throw Object.assign(Error(message),{status});}
function string(value,max=160){ return String(value??'').trim().slice(0,max); }
function number(value, fallback=0){
  if(value===null || value===undefined || value==='')return fallback;
  const n=Number(value);
  if(!Number.isFinite(n)||Math.abs(n)>1e8)fail('数值超出范围');
  return n;
}
function board(id){
  if(!db.prepare('SELECT 1 FROM boards WHERE id=?').get(String(id))) fail('画布不存在',404);
  return id;
}
const mjDefaults=db.prepare('SELECT sref,sw FROM board_mj_styles WHERE board=?');
const visualRule=db.prepare('SELECT suffix FROM board_prompt_rules WHERE board=?');
function visualPrompt(b,kind,prompt,cfg={},roles=[]){
  if(kind!=='image' && kind!=='video')return prompt;
  const suffix=visualRule.get(b)?.suffix;
  if(kind==='video')return composeVideoPrompt(prompt,cfg,roles,suffix).text;
  return suffix && !prompt.includes(suffix)?prompt+'\n\n'+suffix:prompt;
}
function noteDimensions(data,kind){
  const dims={};
  if('width' in data || 'height' in data){
    if(kind==='desk'){
      for(const [k,min,max] of [['width',deskSize.minWidth,deskSize.maxWidth],['height',deskSize.minHeight,deskSize.maxHeight]]){
        if(!(k in data))continue;
        if(!Number.isInteger(data[k])||data[k]<min||data[k]>max)fail('剪辑台尺寸超出范围');
        dims[k]=data[k];
      }
      return dims;
    }
    if(kind!=='note')fail('该节点不支持调整大小');
    for(const [key,min,max] of [['width',noteLimits.minWidth,noteLimits.maxWidth],['height',noteLimits.minHeight,noteLimits.maxHeight]]){
      if(!(key in data))continue;
      const value=data[key];
      if(key==='height' && value==='auto'){dims.height=value;continue;}
      if(!Number.isInteger(value)||value<min||value>max)fail('文本节点尺寸超出范围');
      dims[key]=value;
    }
  }
  return dims;
}
function list(id){return db.prepare('SELECT body FROM nodes WHERE board=? ORDER BY rowid').all(id).map(r=>readNode(r.body));}
function all(){return db.prepare('SELECT body FROM nodes').all().map(r=>readNode(r.body));}
function get(id){const r=db.prepare('SELECT body FROM nodes WHERE id=?').get(id);if(!r)fail('节点不存在',404);return readNode(r.body);}
let history;
function save(record){
  history?.touch(record.id,record.board);
  record.version=(record.version||0)+1;
  db.prepare('INSERT INTO nodes VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(record.id,record.board,JSON.stringify(record));
  return record;
}
function add(b, attrs) {
  board(b);
  let x=number(attrs.x,null),y=number(attrs.y,0);
  if(x===null){
    // Fill a four-column grid and skip occupied cards, including manually moved ones.
    const items=list(b);
    let slot=0;
    do {
      x=(slot%4)*400; y=number(attrs.y,0)+Math.floor(slot/4)*320; slot++;
    } while(items.some(n=>Math.abs(n.x-x)<360&&Math.abs(n.y-y)<285));
  }
  return save({...attrs,x,y,id:randomUUID(),board:b});
}
function patch(id,attrs){return save({...get(id),...attrs});}
const modelKey=name=>name.toLowerCase().replace(/[\s_-]+/g,'');
const modelNames=new Set(grs.models.map(modelKey));
function outputTitle(generator,number){
  const title=generator.title;
  const separator=title.lastIndexOf(' · ');
  let base=title;
  if(separator>0){
    const suffix=modelKey(title.slice(separator+3));
    if(modelNames.has(suffix)||suffix===modelKey(generator.config.model))base=title.slice(0,separator);
  }
  const ending=' · 输出 '+number;
  return string(base,160-ending.length)+ending;
}
const nextOutput=db.prepare('INSERT INTO output_counters VALUES(?,1) ON CONFLICT(generator) DO UPDATE SET last_number=last_number+1 RETURNING last_number');
function addOutput(generator,attrs,{nodes=list(generator.board),measured,batchPrevious}={}){
  const number=nextOutput.get(generator.id).last_number;
  return add(generator.board,{...attrs,...outputPosition(generator,attrs,nodes,measured,batchPrevious),
    parent:generator.id,outputNumber:number,title:outputTitle(generator,number)});
}
function editNode(node,attrs){
  if(!attrs.title||attrs.title===node.title)return patch(node.id,attrs);
  if(node.kind==='generator')return selectionTransaction(()=>{
    const updated=patch(node.id,attrs);
    for(const child of list(node.board)){
      if(child.parent!==node.id||!child.outputNumber||child.customOutputTitle)continue;
      const title=outputTitle(updated,child.outputNumber);
      if(child.title!==title)patch(child.id,{title});
    }
    return updated;
  });
  if(node.outputNumber&&node.parent)attrs.customOutputTitle=attrs.title!==outputTitle(get(node.parent),node.outputNumber);
  return patch(node.id,attrs);
}

// Recover the old model-based titles once. Reserve surviving numbers before filling gaps.
selectionTransaction(()=>{
  const rows=db.prepare(`SELECT p.body AS generator,c.body AS child FROM nodes c
    JOIN nodes p ON p.id=json_extract(c.body,'$.parent')
    WHERE json_extract(p.body,'$.kind')='generator' AND json_extract(c.body,'$.model') IS NOT NULL
    AND json_extract(c.body,'$.outputNumber') IS NULL ORDER BY c.rowid`).all();
  const groups=new Map();
  for(const row of rows){
    const generator=JSON.parse(row.generator);
    if(!groups.has(generator.id))groups.set(generator.id,{generator,children:[]});
    groups.get(generator.id).children.push(JSON.parse(row.child));
  }
  for(const {generator,children} of groups.values()){
    const used=new Set(list(generator.board).filter(n=>n.parent===generator.id&&n.outputNumber).map(n=>n.outputNumber));
    const recovered=children.map(node=>{
      const prefix=node.model+' · 输出 ';
      const match=node.title.startsWith(prefix)&&/^(\d+)(?: · (\d+))?$/.exec(node.title.slice(prefix.length));
      const number=match&&!match[2]?Number(match[1]):0;
      if(number>0&&Number.isSafeInteger(number)&&!used.has(number)){
        used.add(number);
        return {node,number,automatic:true};
      }
      return {node,automatic:Boolean(match)};
    });
    let available=1;
    for(const {node,number,automatic} of recovered){
      while(used.has(available))available++;
      const outputNumber=number||available;
      used.add(outputNumber);
      save({...node,outputNumber,customOutputTitle:!automatic,title:automatic?outputTitle(generator,outputNumber):node.title});
    }
    db.prepare('INSERT INTO output_counters VALUES(?,?) ON CONFLICT(generator) DO UPDATE SET last_number=max(last_number,excluded.last_number)').run(generator.id,Math.max(...used));
  }
});
function json(res,data,status=200){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
async function read(req,limit=100000){
  let buf='',size=0;
  for await(const p of req){size+=p.length;if(size>limit)fail('请求过大',413);buf+=p.toString('binary');}
  try{const data=JSON.parse(Buffer.from(buf,'binary').toString());if(!data||typeof data!=='object'||Array.isArray(data))throw Error();return data;}catch{fail('需要 JSON 对象');}
}
function resolvedInputs(b,cfg,inputs,run=false,target=null){
  if(!Array.isArray(inputs)||inputs.length>100)fail('单节点输入上限为 100 条');
  const refs=inputs.map(i=>{
    const node=get(String(i.source));
    if(node.board!==b)fail('连线两端须在同一画布');
    if(target){
      const visited=new Set(),queue=[node.id];
      while(queue.length){
        const id=queue.pop();if(id===target)fail('这条连线会形成循环');
        if(visited.has(id))continue;visited.add(id);
        const row=db.prepare('SELECT body FROM nodes WHERE id=?').get(id);
        if(row){const parent=JSON.parse(row.body);if(parent.parent)queue.push(parent.parent);for(const edge of parent.inputs||[])queue.push(edge.source);}
      }
    }
    if(run&&node.kind==='generator'){
      const expected=catalog[node.config.route].kind;
      const output=list(b).findLast(n=>n.parent===node.id&&n.status==='ready'&&n.kind===expected);
      if(!output)fail('请先运行上游节点「'+node.title+'」并等待输出');
      return {node:output,role:i.role};
    }
    return {node,role:i.role};
  });
  validateInputs(cfg,refs,run);return refs;
}
function generatorText(cfg,text,previousKind){
  if(cfg.route==='stitch')return '';
  if(cfg.route==='banana-upscale')return catalog[cfg.route].defaultPrompt;
  const recipe=catalog[cfg.route];
  if(recipe.promptLimit){
    if(Array.from(videoPromptBody(text)).length>recipe.promptLimit)fail(recipe.label+' 提示词超过 '+recipe.promptLimit+' 字');
    return videoPrompt(text);
  }
  if(recipe.kind==='video')return videoPrompt(text,12000);
  return string(previousKind==='video'?videoPromptBody(text):text,12000);
}

// Upgrade only editable recipes. Outputs retain their submitted model, prompt and source.
selectionTransaction(()=>{
  const recipes=db.prepare("SELECT body FROM nodes WHERE json_extract(body,'$.kind')='generator'").all();
  for(const row of recipes){
    const n=JSON.parse(row.body);
    if(n.config?.route==='banana-upscale'){
      const cfg=config(n.config);
      const title=/^banana高清放大$/i.test(n.title)?catalog[cfg.route].label:n.title;
      if(title!==n.title||Object.keys(cfg).some(key=>cfg[key]!==n.config[key]))save({...n,config:cfg,title});
      continue;
    }
    if(catalog[n.config?.route]?.kind!=='video')continue;
    const text=videoPrompt(n.text);
    if(text!==n.text)save({...n,text});
  }
});
const work=new Set();
let restarting=false,activeWrites=0;
async function applyResult(id,r) {
  // Store only stable diagnostic IDs, never signed download links.
  if(r.evaTrace)patch(id,{evaTrace:r.evaTrace,...(r.evaSpeed?{evaSpeed:r.evaSpeed}:{})});
  if(r.status==='review'){
    patch(id,{status:'review',remote:r.id,error:r.error,progress:undefined,next:undefined,evaRetries:undefined});
    return;
  }
  if(r.status==='failed'||r.status==='violation'||r.error) throw Error(string(r.error||'生成失败',300));
  if(r.status==='succeeded'){
    const current=get(id);
    if(current.kind==='note'){
      if(typeof r.outputText!=='string'||!r.outputText.trim())throw Error('接口未返回文本');
      patch(id,{status:'ready',progress:100,text:r.outputText,error:''});return;
    }
    if(!r.results?.length)throw Error('生成平台未返回素材');
    if(r.id)patch(id,{remote:r.id,status:'running'});
    const files=[],downloads=[];
    try{
      for(const part of r.results){
        let media;
        if(catalog[current.config?.route]?.provider==='eva')media=await eva.saveResult(part,current.kind,mediaDir);
        else if(part.url)media={...await grs.saveResult(part.url,current.kind,mediaDir),originUrl:part.url};
        else if(part.b64_json)media=await storeMedia(mediaDir,Readable.from([Buffer.from(part.b64_json,'base64')]),'png');
        else throw Error('接口返回了未知素材格式');
        downloads.push(media.file);
        if(current.config?.route==='banana-upscale'){
          const final=await finishUpscale(ffmpeg,mediaDir,current.upscaleSource,media.file,current.config.model);
          downloads.push(final.file);
          media={...final,modelOriginal:{file:media.file,size:media.size}};
        }
        const aspect=await displayAspect(ffmpeg,path.join(mediaDir,media.file),media.kind);
        if(aspect)media.mediaAspect=aspect;
        files.push(media);
      }
      db.exec('BEGIN');
      try{
        patch(id,{...files[0],status:'ready',progress:100,credits:r.usage?.credits,error:'',
          ...(current.config?.route==='happywan'?{ratio:r.usage?.ratio,duration:r.usage?.output_video_duration}: {})});
        const first=get(id);
        let previous=first;
        for(const [i,media] of files.slice(1).entries()){
          const attrs={...media,model:first.model,config:first.config,status:'ready'};
          if(catalog[first.config?.route]?.provider==='eva')
            Object.assign(attrs,{remote:first.remote,evaSpeed:first.evaSpeed,evaTrace:first.evaTrace,text:first.text,inputSnapshot:first.inputSnapshot});
          if(first.outputNumber&&first.parent)previous=addOutput(get(first.parent),attrs,{batchPrevious:previous});
          else add(first.board,{...attrs,x:first.x,y:first.y+(i+1)*295,parent:first.parent,title:first.title+' · '+(i+2)});
        }
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e;}
    }catch(e){for(const file of downloads)await rm(path.join(mediaDir,file),{force:true});throw e;}
  } else {
    if(!r.id)throw Error('生成平台未返回任务编号');
    patch(id,{remote:r.id,status:'running',progress:number(r.progress),error:'',evaRetries:undefined,
      ...(get(id).config?.route==='happywan'?{next:Date.now()+15000}:get(id).config?.route==='eva-banana'?{next:Date.now()+3000}:{}),
      ...(r.evaSpeed?{evaSpeed:r.evaSpeed}:{}),
      ...(r.providerHost?{providerHost:r.providerHost}:{})});
  }
}
async function processJob(n,isNew=false,refs=null,styleSource=null) {
  if(work.has(n.id))return;
  work.add(n.id);
  try {
    if(isNew&&catalog[n.config?.route]?.retired)throw Error('直连已停用');
    if(['speech','stitch'].includes(n.config?.route)){
      const media=n.config.route==='stitch'?await stitchImages(ffmpeg,mediaDir,refs.map(r=>r.node.file),n.config):
        await renderSpeech(ffmpeg,mediaDir,n.text);
      try{patch(n.id,{...media,status:'ready',progress:100,error:''});}
      catch(error){await rm(path.join(mediaDir,media.file),{force:true});throw error;}
      return;
    }
    const route=n.config?.route;
    if(isNew&&refs&&(route==='wan'||route==='grs-happywan')){
      const totals={video:0,audio:0};
      for(const {node,role} of refs)if(role==='video'||role==='audio'){
        const seconds=await durationOf(ffmpeg,path.join(mediaDir,node.file));
        totals[role]+=seconds;
        if(route==='grs-happywan'&&totals[role]>45.01)throw Error('GRS AI HappyWan 的参考视频和参考音频各自总长最多 45 秒');
        if(route==='wan'&&(seconds>15.01||totals.video>15.01))throw Error('Wan 参考视频总时长和每段参考音频均须在 15 秒内');
      }
    }
    let result;
    if(catalog[route]?.provider==='eva'){
      result=isNew?await eva.submit(n,refs,mediaDir,ffmpeg,()=>get(n.id),styleSource):await eva.query(n);
    }else if(n.config?.route==='happywan')result=await happywan.query(n);
    else if(!isNew)result=await grs.query(n.remote);
    else if(n.config?.route==='banana-upscale')result=await submitUpscale(ffmpeg,mediaDir,n,refs,grs.submit);
    else result=await grs.submit(n,refs??(n.parent?get(n.parent):null),mediaDir);
    await applyResult(n.id,result);
  } catch(e) {
    if(!db.prepare('SELECT 1 FROM nodes WHERE id=?').get(n.id))return;
    const current=get(n.id);
    const evaJob=catalog[current.config?.route]?.provider==='eva';
    if(e.evaTrace)patch(n.id,{evaTrace:e.evaTrace});
    const canRetry=current.remote && (!evaJob||(current.evaRetries||0)<8) && (e.transient || e.name==='TimeoutError' || e.name==='TypeError' || e.message.includes('下载失败'));
    const verify=isNew&&!current.remote&&!e.notSubmitted&&!catalog[current.config?.route]?.local;
    patch(n.id,canRetry?{...(evaJob?{evaRetries:(current.evaRetries||0)+1}:{}),error:e.transient&&current.config?.route==='happywan'?string(e.message,250):'正在重试查询或下载',next:Date.now()+30000}:{status:'failed',error:string(e.message,300)+(verify?'（请先在平台核对提交记录）':'')});
  } finally{work.delete(n.id);}
}
for(const n of all())if(n.status==='submitting')patch(n.id,{status:'failed',error:catalog[n.config?.route]?.provider==='eva'?'提交中断，请在 EVA 仪表盘核对任务记录':n.config?.route==='speech'?'本机配音中断，可重新运行':n.config?.route==='stitch'?'本机拼图中断，可重新拼接':n.config?.route==='music'?'生成中断，请在 MiniMax 核对用量后重新运行':n.config?.route==='happywan'?'提交中断，请在阿里云百炼核对任务记录':'提交中断，请在 GRS AI 核对任务记录'});
const runningJobs=db.prepare("SELECT body FROM nodes WHERE json_extract(body,'$.status')='running' AND json_extract(body,'$.remote') IS NOT NULL");
setInterval(()=>{
  if(restarting)return;
  for(const row of runningJobs.iterate()){
    const n=JSON.parse(row.body);
    if(!n.next||n.next<=Date.now())void processJob(n);
  }
},5000).unref();
const cuts=roughCuts({db,mediaDir,ffmpeg,get,list,add});
const desks=editDesks({mediaDir,ffmpeg,get,list,add,patch,boardTitle:id=>db.prepare('SELECT title FROM boards WHERE id=?').get(id).title});
const archive=await projectArchive(db,dataDir,root);
const packager=boardPackager({db,root,mediaDir,list,cuts,archive,getDefaultRoot,selectionTransaction});
function selectionTransaction(change){
  db.exec('BEGIN IMMEDIATE');
  try{
    const result=change();
    db.exec('COMMIT');
    return result;
  }catch(error){db.exec('ROLLBACK');throw error;}
}
function removeNodes(boardId, ids){
  history.deleting(boardId,ids);
  const nodes=list(boardId);
  for(const n of nodes){
    const pending=['submitting','running'].includes(n.status);
    if((ids.has(n.id)&&(work.has(n.id)||pending))||(ids.has(n.parent)&&pending))fail('等待生成任务完成后再移除');
  }
  for(const n of nodes){
    if(ids.has(n.id))continue;
    const attrs={};
    if(n.inputs?.some(edge=>ids.has(edge.source))){
      if(n.kind==='desk')Object.assign(attrs,desks.prune(n,ids));
      else attrs.inputs=n.inputs.filter(edge=>!ids.has(edge.source));
    }
    if(ids.has(n.parent))attrs.parent=null;
    if(Object.keys(attrs).length)patch(n.id,attrs);
  }
  cuts.removeSources(boardId,ids);
  const del=db.prepare('DELETE FROM nodes WHERE id=? AND board=?');
  for(const id of ids)del.run(id,boardId);
}
// Only a random handle goes on the OS clipboard. Never accept file paths, job
// metadata or arbitrary node bodies from clipboard text.
const copiedSelections=new Map();
function snapshotSelection(boardId,nodes){
  if(!Array.isArray(nodes)||!nodes.length)fail('请选择要复制的节点');
  const seen=new Set();
  return nodes.map(entry=>{
    const n=get(String(entry?.id));
    if(n.board!==boardId||seen.has(n.id))fail('选区不属于当前画布');
    seen.add(n.id);
    if(n.version!==entry.version)fail('节点已更新，请重新复制',409);
    if(work.has(n.id)||['submitting','running'].includes(n.status))fail('生成完成后再复制输出');
    const draft=entry.draft;
    if(draft&&n.kind==='note')n.text=String(draft.text??'').slice(0,20000);
    if(draft&&n.kind==='generator'){
      const cfg=config(draft.config);
      if(catalog[cfg.route].retired)fail('直连已停用，请先切换接口');
      resolvedInputs(boardId,cfg,draft.inputs,false,n.id);
      Object.assign(n,{config:cfg,inputs:draft.inputs,title:string(draft.title)||'生成节点',
        text:generatorText(cfg,draft.text,catalog[n.config.route].kind)});
    }
    for(const key of ['remote','originUrl','providerHost','runKey','importKey','next','progress','version'])delete n[key];
    return n;
  });
}
function copySelection(boardId,{token,nodes}){
  if(typeof token!=='string'||!/^[a-f0-9-]{36}$/.test(token)||copiedSelections.has(token))fail('复制标识无效');
  const snapshot=snapshotSelection(boardId,nodes);
  const bytes=Buffer.byteLength(JSON.stringify(snapshot));
  const limit=32*1024*1024;
  if(bytes>limit)fail('选区过大，请分批复制');
  let total=bytes;
  for(const entry of copiedSelections.values())total+=entry.bytes;
  while(copiedSelections.size>=8||total>limit){
    const oldest=copiedSelections.keys().next().value;
    total-=copiedSelections.get(oldest).bytes;
    copiedSelections.delete(oldest);
  }
  copiedSelections.set(token,{boardId,snapshot,bytes});
  return {count:snapshot.length};
}
function pasteSelection(boardId,{token,x,y}){
  const saved=copiedSelections.get(token);
  if(!saved)fail('节点剪贴板已失效，请重新复制',410);
  const nodes=structuredClone(saved.snapshot);
  const dx=number(x)-Math.min(...nodes.map(n=>n.x)),dy=number(y)-Math.min(...nodes.map(n=>n.y));
  return insertSelection(boardId,saved.boardId,nodes,dx,dy);
}
function insertSelection(boardId,sourceBoard,nodes,dx,dy){
  const ids=new Map(nodes.map(n=>[n.id,randomUUID()]));
  const exists=db.prepare('SELECT 1 FROM nodes WHERE board=? AND id=?');
  const reference=id=>ids.get(id)||(boardId===sourceBoard&&exists.get(boardId,id)?id:null);
  const remap=edges=>edges.map(e=>({...e,source:reference(e.source)})).filter(e=>e.source);
  return selectionTransaction(()=>{
    const counters=new Map();
    for(const n of nodes){
      n.id=ids.get(n.id);n.board=boardId;n.x=number(n.x+dx);n.y=number(n.y+dy);
      if(n.inputs)n.inputs=remap(n.inputs);
      // Copies have no EVA task id. On this board keep the original MJ source.
      if(n.config?.route==='midjourney'&&n.config.sref?.startsWith('image:')&&boardId!==sourceBoard){
        delete n.config.sref;delete n.config.sw;
      }
      if(n.inputSnapshot)n.inputSnapshot=remap(n.inputSnapshot);
      if(n.kind==='desk'){
        for(const row of lanes(n.cut))for(const clip of row.clips){
          clip.source=reference(clip.source);
          if(!clip.source)fail('请把剪辑台引用的素材一起选中后复制');
        }
      }
      // A standalone copy is an independent asset, never a new take on the original generator.
      if(n.parent)n.parent=ids.get(n.parent)||null;
      if(!n.parent){
        for(const k of ['outputNumber','customOutputTitle','cutRevision','extractedAudio'])delete n[k];
      }else if(n.outputNumber)counters.set(n.parent,Math.max(counters.get(n.parent)||0,n.outputNumber));
      save(n);
    }
    for(const [id,last] of counters)db.prepare('INSERT INTO output_counters VALUES(?,?)').run(id,last);
    return {ids:[...ids.values()]};
  });
}
function disconnect(boardId,{target,source,parent,role,version}){
  return selectionTransaction(()=>{
    const n=get(String(target));
    if(n.board!==boardId||get(String(source)).board!==boardId)fail('连线不属于当前画布');
    if(n.version!==version)fail('连线已更新，请重试',409);
    if(parent&&n.parent===source){
      if(work.has(n.id)||['submitting','running'].includes(n.status))fail('请等待生成完成后再断开');
      return patch(n.id,{parent:null});
    }
    if(!parent&&n.inputs?.some(e=>e.source===source&&e.role===role)){
      if(n.kind==='desk')return patch(n.id,desks.prune(n,new Set([source])));
      return patch(n.id,{inputs:n.inputs.filter(e=>e.source!==source||e.role!==role)});
    }
    fail('这条连线已不存在',409);
  });
}
function changeSelection(boardId,action,data){
  if(action==='copy')return copySelection(boardId,data);
  if(action==='paste')return pasteSelection(boardId,data);
  if(action==='duplicate'){
    if(!Number.isFinite(data.dx)||!Number.isFinite(data.dy))fail('复制距离无效');
    return insertSelection(boardId,boardId,snapshotSelection(boardId,data.nodes),data.dx,data.dy);
  }
  const entries=data.nodes;
  if(!Array.isArray(entries)||!entries.length)fail('请选择画布上的节点');
  if(action==='move'&&(!Number.isFinite(data.dx)||!Number.isFinite(data.dy)))fail('移动距离无效');
  return selectionTransaction(()=>{
    const ids=new Set();
    for(const entry of entries){
      if(typeof entry?.id!=='string'||ids.has(entry.id))fail('选区包含无效或重复节点');
      const n=get(entry.id);
      if(n.board!==boardId)fail('选区跨越了画布');
      ids.add(n.id);
      if(action==='move'){
        if(n.x!==entry.x||n.y!==entry.y)fail('节点位置已更新，请重新拖动',409);
        save({...n,x:number(n.x+data.dx),y:number(n.y+data.dy)});
      }else if(n.version!==entry.version)fail('节点已更新，请核对选区后再删除',409);
    }
    if(action==='delete')removeNodes(boardId,ids);
    return {count:ids.size};
  });
}

const finishFiles=Object.fromEntries(finishes.filter(([, ,file])=>file).map(([, ,file])=>['/'+file,file]));
const files={...finishFiles,
  '/vibe.js':'vibe.js','/prompt-optimizer.js':'prompt-optimizer.js','/video-directions.js':'video-directions.js',
  '/image-viewer.js':'image-viewer.js','/image-viewer.css':'image-viewer.css',
  '/output-layout.js':'output-layout.js','/stitch-layout.js':'stitch-layout.js','/node-finish.js':'node-finish.js','/eva-editor.js':'eva-editor.js','/seed-audio.js':'seed-audio.js','/muse.js':'muse.js','/video-rates.js':'video-rates.js','/mj-lines.js':'mj-lines.js','/kling.js':'kling.js','/cinema-skills.js':'cinema-skills.js','/desk-audio.js':'desk-audio.js','/board-presence.js':'board-presence.js','/timeline-preview.js':'timeline-preview.js','/workspace.css':'workspace.css','/workspace-controls.js':'workspace-controls.js','/music-editor.js':'music-editor.js','/workspace-surface.js':'workspace-surface.js','/browser-surface.js':'browser-surface.js','/project-menu.js':'project-menu.js','/project-menu.css':'project-menu.css','/desk-layout.js':'desk-layout.js','/desk-timeline.js':'desk-timeline.js','/edit-desk.js':'edit-desk.js','/desk-player.js':'desk-player.js','/edit-desk.css':'edit-desk.css','/video-prompt.js':'video-prompt.js','/note-size.js':'note-size.js','/light.js':'light.js','/welcome.js':'welcome.js','/prism.css':'prism.css','/glass-wave.webp':'glass-wave.webp','/announcement.json':'announcement.json','/support-qr.png':'support-qr.png','/canvas-actions.js':'canvas-actions.js','/open-audio.js':'open-audio.js','/roughcut.js':'roughcut.js','/':'index.html','/style.css':'style.css','/app.js':'app.js','/generator.js':'generator.js','/icons.js':'icons.js','/avatar.png':'avatar.png'};
const hosts=new Set(['127.0.0.1:'+port,'localhost:'+port]);
let keyReady=grs.configured();
let evaReady=eva.configured();
let claudeReady=eva.claudeConfigured();
const vibe=vibeStore(db,messages=>eva.vibeChat(messages,claudeReady));
const optimizations=promptHistory(db,(data,history)=>eva.optimizePrompt(data,claudeReady,history),eva.claudeModels[0].id);
history=canvasHistory({db,readNode,save,transaction:selectionTransaction,working:id=>work.has(id)});
const keyMode=process.env.GRSAI_API_KEY?'environment':process.platform==='darwin'?'keychain':'manual';
const localSpeech=Boolean(ffmpeg)&&process.platform==='darwin';
const instance=randomUUID();
const hasUnfinishedSubmission=db.prepare("SELECT 1 FROM nodes WHERE json_extract(body,'$.status')='submitting' LIMIT 1");
const busy=()=>Boolean(work.size||activeWrites||vibe.busy()||optimizations.busy()||hasUnfinishedSubmission.get());
async function restartService(res){
  if(restarting||busy())fail('本机服务正在处理保存、生成或导出，请稍后再重启。',409);
  restarting=true;
  try{
    const log=openSync(path.join(dataDir,'service.log'),'a',0o600);
    try{
      await new Promise((resolve,reject)=>{
        const child=spawn(process.execPath,[fileURLToPath(import.meta.url)],{
          cwd:root,detached:true,stdio:['ignore',log,log],
          env:{...process.env,ZTV_RESTART_FROM:String(process.pid)}
        });
        child.once('spawn',()=>{child.unref();resolve();});
        child.once('error',reject);
      });
    }finally{closeSync(log);}
  }catch(error){restarting=false;throw error;}
  res.once('close',stopService);
  json(res,{instance},202);
}
const revision=db.prepare('SELECT total_changes() AS writes, data_version AS external FROM pragma_data_version');
// Short leases keep crashed windows from claiming a peer. Background tabs get
// a longer lease because browsers coalesce their timers. No project data is written.
const sessions = new Map();
function canvasPresence(data) {
  const {session, platform, sequence} = data;
  if (typeof session !== 'string' || !/^[a-f0-9-]{36}$/i.test(session) ||
      !['web','mac'].includes(platform) || !Number.isSafeInteger(sequence) || sequence < 1 ||
      typeof data.board !== 'string') fail('画布连接参数无效');
  const now = Date.now();
  for (const [key, entry] of sessions) if (entry.expires <= now) sessions.delete(key);
  const previous = sessions.get(session);
  if (!previous || sequence > previous.sequence) {
    const id = data.board && board(data.board);
    // Keep the sequence even after leaving so a late heartbeat cannot rejoin.
    sessions.set(session, {board:id, platform, sequence,
      expires:now + (!id || data.hidden ? 90000 : 12000)});
  }
  const peer = Boolean(data.board) && [...sessions.values()].some(entry =>
    entry.board === data.board && entry.platform !== platform);
  return {peer};
}
const server=http.createServer(async(req,res)=>{
 try {
  if(!hosts.has(req.headers.host))fail('仅限本机访问',403);
  const u=new URL(req.url,'http://127.0.0.1'), p=u.pathname,q=u.searchParams;
  const write=!['HEAD','GET'].includes(req.method);
  if(write && (req.headers['x-canvas-client']!=='1'||(req.headers.origin && ![...hosts].includes(req.headers.origin.replace(/^http:\/\//,'')))))fail('请求来源无效',403);
  const client=req.headers['x-canvas-history'];
  if(client!==undefined&&!/^[a-f0-9-]{36}$/.test(client))fail('画布窗口标识无效');
  const edit=(label,change)=>history.record(client,label,change);
  if(p==='/api/runtime'&&req.method==='GET')return json(res,{...buildInfo,instance,restarting,busy:busy()});
  if(p==='/api/service/restart'&&req.method==='POST')return await restartService(res);
  if(write && p!=='/api/presence'){
    if(restarting)fail('本机服务正在重启，请稍后再试。',503);
    activeWrites++;
    res.once('close',()=>activeWrites--);
  }
  if(!write && Object.hasOwn(files,p)) {
    const file=files[p];
    return await sendFile(req,res,path.join(root,'public',file),({html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',png:'image/png',webp:'image/webp',json:'application/json; charset=utf-8'})[extOf(file)],'no-cache');
  }
  const previewFile=p.match(/^\/desk-preview\/([a-f0-9]{64})\.mp4$/);
  if(!write&&previewFile)return await sendFile(req,res,desks.previewFile(previewFile[1]),'video/mp4','private, max-age=31536000, immutable');
  const media=p.match(/^\/(media|thumb|desk-strip|desk-wave)\/([0-9a-f-]{36}\.[a-z0-9]+)$/);
  if(!write && media && Object.hasOwn(types,extOf(media[2]))) {
    let file=path.join(mediaDir,media[2]),type=types[extOf(file)];
    if(media[1]==='thumb'){
      // Never cache a multi-megapixel original under an immutable thumbnail URL.
      file=await thumbnail(ffmpeg,mediaDir,media[2],q.get('size')==='224');
      type='image/jpeg';
    }
    if(media[1].startsWith('desk-')){
      const wave=media[1]==='desk-wave';
      if(!type.startsWith('video/')&&!(wave&&type.startsWith('audio/')))fail('素材类型与预览图不符');
      file=await deskPreview(ffmpeg,mediaDir,media[2],media[1]);type=wave?'image/png':'image/jpeg';
    }
    return await sendFile(req,res,file,type,'private, max-age=31536000, immutable');
  }
  if (p === '/api/presence' && req.method === 'POST')
    return json(res, canvasPresence(await read(req, 1024)));
  if(req.method==='GET' && p==='/api/cinema-skills'){
    const id=q.get('id');
    if(!id)return json(res,cinemaSkills.map(({id,name,guide})=>({id,name,guide})));
    const skill=cinemaSkills.find(item=>item.id===id);
    if(!skill)fail('未找到这项摄影技能',404);
    const sources=JSON.parse(await readFile(path.join(root,'cinema-skills','sources.json'),'utf8'));
    const src=sources[id];
    return json(res,{...skill,license:src.license,source:'https://github.com/'+src.repository+'/blob/'+src.commit+'/'+src.upstream,
      document:await readFile(path.join(root,src.document),'utf8')});
  }
  if(!write && p==='/api/state') {
    const {writes,external}=revision.get();
    const tag='"'+instance+'-'+Number(keyReady)+'-'+Number(evaReady)+'-'+Number(claudeReady)+'-'+writes+'-'+external+'-'+encodeURIComponent(q.get('board')||'')+'"';
    res.setHeader('ETag',tag);
    if(req.headers['if-none-match']===tag){res.writeHead(304,{'Cache-Control':'no-store'});return res.end();}
    const rawBoards=db.prepare('SELECT * FROM boards ORDER BY rowid').all();
    const defaultRoot=await getDefaultRoot();
    const boards=await archive.decorateBoards(rawBoards,defaultRoot);
    const id=q.get('board')||boards[0]?.id;
    const nodes=id?list(board(id)):[];
    return json(res,{app:'重子工作台',release:buildInfo,nodeFinish:archive.layout.finish(),boards,board:id,nodes,grs:keyReady,keyMode,eva:evaReady,evaKeyMode:eva.keyMode,
      claude:claudeReady,claudeKeyMode:eva.claudeKeyMode,claudeModels:eva.claudeModels,vibeModel:eva.vibeModel,localSpeech,workspaceFolders:process.platform==='darwin',projectFolders,defaultRoot,mjStyle:id?(mjDefaults.get(id)||null):null,visualPromptRule:id?(visualRule.get(id)?.suffix||''):'',models:grs.models,catalog:visibleCatalog(nodes),imageUpscale,trim:Boolean(ffmpeg),roughcut:id?cuts.draft(id):null});
  }
  const disconnectRoute=p.match(/^\/api\/boards\/([-\w]+)\/disconnect$/);
  if(disconnectRoute&&req.method==='POST'){
    const data=await read(req);
    return json(res,edit('断开连线',()=>disconnect(board(disconnectRoute[1]),data)));
  }
  const historyRoute=p.match(/^\/api\/boards\/([-\w]+)\/history$/);
  if(historyRoute&&req.method==='POST'){
    const {action,dirty}=await read(req);
    return json(res,history.replay(client,board(historyRoute[1]),action,dirty));
  }
  const selectionRoute=p.match(/^\/api\/boards\/([-\w]+)\/selection\/(move|delete|copy|paste|duplicate)$/);
  if(selectionRoute&&req.method==='POST'){
    const data=await read(req,8*1024*1024);
    const id=board(selectionRoute[1]),action=selectionRoute[2];
    const label={move:'移动节点',delete:'删除节点',paste:'粘贴节点',duplicate:'复制节点'}[action];
    if(!label)return json(res,changeSelection(id,action,data));
    return json(res,edit(label,()=>changeSelection(id,action,data)));
  }
  const mjRoute=p.match(/^\/api\/boards\/([-\w]+)\/mj-style$/);
  if(req.method==='PUT'&&mjRoute){
    const d=await read(req),id=board(mjRoute[1]);
    const style=eva.styleSettings(d);
    if(!Object.hasOwn(d,'sref'))fail('缺少风格参考，清除时请传空字符串');
    if(style.sref){
      eva.styleSource(style,list(id));
      db.prepare('INSERT INTO board_mj_styles VALUES(?,?,?) ON CONFLICT(board) DO UPDATE SET sref=excluded.sref,sw=excluded.sw').run(id,style.sref,style.sw);
    }else db.prepare('DELETE FROM board_mj_styles WHERE board=?').run(id);
    return json(res,{board:id,mjStyle:mjDefaults.get(id)||null});
  }
  const ruleRoute=p.match(/^\/api\/boards\/([-\w]+)\/visual-prompt-rule$/);
  if(req.method==='PUT' && ruleRoute){
    const id=board(ruleRoute[1]),d=await read(req);
    if(typeof d.suffix!=='string'||d.suffix.length>1000)fail('画面提示词规则须为 1000 字以内的文本');
    const suffix=d.suffix.trim();
    if(suffix)db.prepare('INSERT INTO board_prompt_rules(board,suffix) VALUES(?,?) ON CONFLICT(board) DO UPDATE SET suffix=excluded.suffix').run(id,suffix);
    else db.prepare('DELETE FROM board_prompt_rules WHERE board=?').run(id);
    return json(res,{board:id,suffix});
  }
  if(p==='/api/desks' && req.method==='POST'){
    const d=await read(req);
    return json(res,await desks.create(board(d.board),d,noteDimensions(d,'desk'),fn=>edit('新建剪辑台',fn)),201);
  }
  const deskRoute=p.match(/^\/api\/desks\/([\w-]+)(?:\/(inputs|clip|export|jianying|preview|original-audio))?$/);
  if(deskRoute && req.method==='GET' && deskRoute[2]==='original-audio')return json(res,await desks.originalAudio(deskRoute[1]));
  if(deskRoute && write){
    const d=await read(req,512*1024),id=deskRoute[1],action=deskRoute[2];
    if(!action && req.method==='PUT')return json(res,await desks.save(id,d));
    if(action==='inputs' && req.method==='POST')return json(res,await desks.connect(id,d,fn=>edit('接入素材',fn)));
    if(action==='preview' && req.method==='POST')return json(res,await desks.preview(id,d.revision,d.cachedOnly===true));
    if(action==='jianying' && req.method==='POST'){
      const draft=await desks.toJianying(id,d.revision,{requestId:d.requestId,timelineName:d.timelineName,lookupOnly:d.lookupOnly===true});
      return json(res,draft,d.lookupOnly===true||draft.alreadyImported?200:201);
    }
    if(action==='export' && req.method==='POST')return json(res,await desks.output(id,d.revision));
    if(action==='clip' && req.method==='POST'){
      const n=get(id);
      if(n.kind!=='desk')fail('请选择剪辑台');
      return json(res,await desks.entry(n.board,d.source,d.track,{},id));
    }
  }
  const cutRoute=p.match(/^\/api\/boards\/([-\w]+)\/roughcut(\/export)?$/);
  if(cutRoute && write){
    const id=board(cutRoute[1]),data=await read(req);
    if(!cutRoute[2] && req.method==='PUT') return json(res,await cuts.saveDraft(id,data));
    if(cutRoute[2] && req.method==='POST') return json(res,await cuts.exportDraft(id,data.version));
  }
  const vibePath=p.match(/^\/api\/boards\/([-\w]+)\/vibe$/);
  if(vibePath&&req.method==='POST'){
    const data=await read(req,150000),b=board(vibePath[1]);
    if(data.action==='send')return json(res,await vibe.send(b,data));
    if(!['open','new'].includes(data.action))fail('未知的对话操作');
    return json(res,vibe.open(b,data));
  }
  if(req.method==='POST' && p==='/api/prompt/history')return json(res,optimizations.open(await read(req,4096)));
  if(req.method==='POST' && p==='/api/prompt/optimize'){
    return json(res,await optimizations.send(await read(req,140000)));
  }
  if(req.method==='POST' && p==='/api/settings/claude-check')return json(res,await eva.checkClaude(claudeReady));
  if(req.method==='POST' && p==='/api/settings/eva-check')return json(res,await eva.check());
  if(req.method==='POST' && p==='/api/settings/copy-key'){
    const {provider}=await read(req,1024);
    const keys={eva:eva.apiKey,grs:grs.apiKey};
    if(!Object.hasOwn(keys,provider))fail('未知 API 平台');
    if(process.platform!=='darwin')fail('复制密钥需要本机 macOS 剪贴板');
    const key=await Promise.resolve().then(keys[provider]).catch(()=>null);
    if(!key)fail('未读取到 API Key，请检查本机配置和登录钥匙串。',409);
    await new Promise((resolve,reject)=>{
      const child=execFile('/usr/bin/pbcopy',[],{timeout:5000},error=>{
        if(error)reject(Error('无法写入本机剪贴板，请重试。'));else resolve();
      });
      child.stdin.on('error',()=>{});child.stdin.end(key);
    });
    return json(res,{copied:true});
  }
  if(req.method==='POST' && ['/api/settings/eva-key','/api/settings/claude-key','/api/settings/grs-key'].includes(p)){
    const provider=p.split('/').pop().split('-')[0];
    const [mode,env]={eva:[eva.keyMode,'EVA_API_KEY'],claude:[eva.claudeKeyMode,'EVA_CLAUDE_API_KEY'],grs:[keyMode,'GRSAI_API_KEY']}[provider];
    if(mode!=='keychain')fail('请在本机运行环境中设置 '+env);
    const {key}=await read(req,16*1024);
    const pattern=provider!=='grs'?/^[a-zA-Z0-9._~+/=-]{10,8192}$/:/^[a-zA-Z0-9_.-]{10,256}$/;
    if(typeof key!=='string'||key!==key.trim()||!pattern.test(key))fail('密钥格式无效');
    await new Promise((resolve,reject)=>{
      const child=execFile('python3',[path.join(root,'configure-key.py'),'--stdin','--provider',provider],{timeout:25000},error=>{
        if(error)reject(Error('保存失败，请检查本机登录钥匙串是否已解锁'));else resolve();
      });
      child.stdin.on('error',()=>{});child.stdin.end(key);
    });
    if(provider==='claude')claudeReady=true;else if(provider==='eva')evaReady=true;else keyReady=true;
    return json(res,{configured:true});
  }
  if(req.method==='POST' && p==='/api/projects/folder'){
    const {action}=await read(req);
    return json(res,await workspaceFolder(action,root));
  }
  if(req.method==='PUT' && p==='/api/settings/node-finish'){
    const {finish}=await read(req,1024);
    if(resolveFinish(finish)[0]!==finish)fail('未知节点外观');
    archive.layout.setFinish(finish);
    return json(res,{finish});
  }
  const markerRoute=p.match(/^\/api\/boards\/([-\w]+)\/marker$/);
  if(req.method==='PUT'&&markerRoute){
    const {marker}=await read(req,1024),id=board(markerRoute[1]);
    archive.layout.setMarker(id,marker);
    const {boards}=await archive.info(id,await getDefaultRoot());
    return json(res,{boards});
  }
  const positionRoute=p.match(/^\/api\/boards\/([-\w]+)\/position$/);
  if(req.method==='PUT'&&positionRoute){
    const data=await read(req,2048),id=board(positionRoute[1]);
    const {boards}=await archive.info(id,await getDefaultRoot());
    return json(res,{boards:selectionTransaction(()=>archive.layout.change(boards,board(id),data))});
  }
  if(req.method==='GET' && p==='/api/projects'){
    return json(res,{...await archive.info(q.get('board'),await getDefaultRoot(true)),finder:process.platform==='darwin',explorer:process.platform==='win32'});
  }
  if(req.method==='POST' && p==='/api/projects/open'){
    const d=await read(req);
    const {folder,available}=await archive.info(board(d.board));
    if(!available||!projectFolders)fail('项目目录暂时无法打开');
    await revealPath(folder);
    return json(res,{opened:true});
  }
  if(req.method==='POST' && p==='/api/projects/rebind'){
    const d=await read(req), id=board(d.board);
    let project;
    try{project=await archive.binding(d.projectFolder,{create:Boolean(d.createFolder)});}
    catch(error){fail('项目文件夹不可用：'+error.message);}
    const defaultRoot=await getDefaultRoot(true);
    let category=d.category;
    if(category!==undefined && !['default','custom'].includes(category))fail('项目目录分类无效');
    if(!category)category=path.isAbsolute(project)?archive.classify(project,defaultRoot):'custom';
    const previous=await archive.info(id,defaultRoot);
    selectionTransaction(()=>{
      if(previous.category!==category)archive.layout.ungroup(id);
      db.prepare('INSERT INTO archive_projects VALUES(?,?) ON CONFLICT(board) DO UPDATE SET project=excluded.project').run(id,project);
      db.prepare('INSERT INTO board_categories VALUES(?,?) ON CONFLICT(board) DO UPDATE SET category=excluded.category').run(id,category);
    });
    let archiveWarning='';
    try{await archive.runSync(id);}catch{archiveWarning='项目文件夹已更新，归档同步将稍后自动重试。';}
    return json(res,{...await archive.info(id,defaultRoot),finder:process.platform==='darwin',explorer:process.platform==='win32',...(archiveWarning?{archiveWarning}:{})});
  }
  const boardExportRoute=p.match(/^\/api\/boards\/([-\w]+)\/export$/);
  if(boardExportRoute && !write){
    const id=board(boardExportRoute[1]);
    const exp=await packager.exportBoard(id);
    const encoded=encodeURIComponent(exp.filename);
    res.writeHead(200,{
      'Content-Type':'application/octet-stream',
      'Content-Length':String(exp.size),
      'Content-Disposition':`attachment; filename="board.ztv"; filename*=UTF-8''${encoded}`,
      'Cache-Control':'no-store'
    });
    if(req.method==='HEAD'){exp.cleanup();return res.end();}
    const stream=createReadStream(exp.filePath);
    res.on('close',exp.cleanup);
    stream.on('error',()=>{exp.cleanup();if(!res.writableEnded)res.end();});
    stream.pipe(res);
    return;
  }
  if(req.method==='POST' && p==='/api/boards/import'){
    const maxBytes=2*1024*1024*1024;
    const tempDir=await mkdtemp(path.join(os.tmpdir(),'ztv-upload-'));
    const tempZip=path.join(tempDir,'upload.ztv');
    try{
      await new Promise((resolve,reject)=>{
        let received=0;
        const out=createWriteStream(tempZip,{mode:0o600});
        req.on('data',chunk=>{
          received+=chunk.length;
          if(received>maxBytes){
            req.destroy();
            out.destroy();
            reject(Object.assign(Error('画布包体积超过 2GB 限制'),{status:413}));
            return;
          }
          if(!out.write(chunk))req.pause();
        });
        out.on('drain',()=>req.resume());
        req.on('end',()=>out.end());
        req.on('error',err=>{out.destroy();reject(err);});
        out.on('error',reject);
        out.on('finish',resolve);
      });
      const result=await packager.importBoard(tempZip,{
        titleOverride:q.get('title')||'',
        projectFolder:q.get('projectFolder')||'',
        category:q.get('category')||''
      });
      return json(res,result,201);
    }finally{
      await rm(tempDir,{recursive:true,force:true}).catch(()=>{});
    }
  }
  const boardDeletePlanRoute=p.match(/^\/api\/boards\/([-\w]+)\/delete-plan$/);
  if(boardDeletePlanRoute && !write){
    const id=board(boardDeletePlanRoute[1]);
    const row=db.prepare('SELECT id,title FROM boards WHERE id=?').get(id);
    const defaultRoot=await getDefaultRoot(true);
    const plan=await archive.deletePlan(id,defaultRoot);
    return json(res,{id:row.id,title:row.title,category:plan.category,folder:plan.folder,paths:plan.paths,exists:plan.exists,preserveLocal:Boolean(plan.preserveLocal)});
  }
  const boardRoute=p.match(/^\/api\/boards\/([-\w]+)$/);
  if(boardRoute && req.method==='DELETE'){
    const id=board(boardRoute[1]);
    const defaultRoot=await getDefaultRoot(true);
    let removedPaths=[], preserveLocal=false;
    try{
      const result=await archive.deleteBoardFiles(id,defaultRoot);
      removedPaths=result.removed;
      preserveLocal=Boolean(result.plan?.preserveLocal);
    }catch(error){fail('删除本地目录失败：'+error.message,500);}
    selectionTransaction(()=>{
      db.prepare('DELETE FROM nodes WHERE board=?').run(id);
      db.prepare('DELETE FROM roughcuts WHERE board=?').run(id);
      db.prepare('DELETE FROM archive_projects WHERE board=?').run(id);
      db.prepare('DELETE FROM archive_media WHERE board=?').run(id);
      db.prepare('DELETE FROM board_categories WHERE board=?').run(id);
      db.prepare('DELETE FROM board_prompt_rules WHERE board=?').run(id);
      db.prepare('DELETE FROM boards WHERE id=?').run(id);
    });
    const rawBoards=db.prepare('SELECT * FROM boards ORDER BY rowid').all();
    const boards=await archive.decorateBoards(rawBoards,defaultRoot);
    history.forget(id);
    return json(res,{deleted:id,removedPaths,preserveLocal,boards,nextBoard:boards[0]?.id||''});
  }
  if(boardRoute && req.method==='PATCH'){
    const id=board(boardRoute[1]), d=await read(req), title=string(d.title,100);
    if(!title)fail('请输入画布名称');
    const defaultRoot=await getDefaultRoot(true);
    let renamedFolder=null;
    if(d.renameFolder){
      try{renamedFolder=await archive.renameBoardFolder(id,title,defaultRoot);}
      catch(error){fail(error.message,error.status||400);}
    }
    try{
      selectionTransaction(()=>{
        db.prepare('UPDATE boards SET title=? WHERE id=?').run(title,id);
        if(renamedFolder?.updateBinding){
          db.prepare('INSERT INTO archive_projects VALUES(?,?) ON CONFLICT(board) DO UPDATE SET project=excluded.project').run(id,renamedFolder.to);
        }
      });
    }catch(error){
      if(renamedFolder){
        await import('node:fs/promises').then(fs=>fs.rename(renamedFolder.to,renamedFolder.from)).catch(()=>{});
      }
      throw error;
    }
    let archiveWarning='';
    try{await archive.runSync(id);}catch{archiveWarning='画布已重命名，归档同步将稍后自动重试。';}
    const stateInfo=await archive.info(id,defaultRoot);
    return json(res,{id,title,folder:stateInfo.folder,category:stateInfo.category,boards:stateInfo.boards,renamedFolder:renamedFolder?{from:renamedFolder.from,to:renamedFolder.to}:null,...(archiveWarning?{archiveWarning}:{})});
  }
  if(req.method==='POST' && p==='/api/boards'){
    const d=await read(req),id=d.id||randomUUID(),title=string(d.title);
    if(!title||!/^[-\w]{1,100}$/.test(id))fail('画布名称或 ID 无效');
    if(db.prepare('SELECT 1 FROM boards WHERE id=?').get(id))fail('画布已存在',409);
    if(d.parentId!=null){
      if(typeof d.parentId!=='string'||d.project||d.projectFolder||d.createFolder||d.category!=null)fail('子画布沿用主画布的项目目录');
      const parent=await archive.info(board(d.parentId),await getDefaultRoot());
      const root=parent.boards.find(b=>b.id===d.parentId);
      if(!root||root.parentId)fail('请在主画布下新建子画布，最多支持两层',409);
      if(parent.folder&&!parent.available)fail('主画布的项目文件夹当前无法访问，请先检查磁盘连接');
      d.projectFolder=parent.folder;
      d.category=root.category;
    }
    let project=d.project, category=d.category;
    if(category!==undefined && !['default','custom'].includes(category))fail('项目目录分类无效');
    if(d.projectFolder){
      if(project)fail('请选择一个项目归属');
      try{project=await archive.binding(d.projectFolder,{create:Boolean(d.createFolder)});}catch(error){fail('项目文件夹不可用：'+error.message);}
    }else if(project && !(await archive.info()).projects.includes(project))fail('请选择已登记的项目目录');
    if(!category){
      if(d.createFolder)category='default';
      else if(project)category=archive.categoryForProject(project)||(path.isAbsolute(project)?archive.classify(project,await getDefaultRoot()):'custom');
    }
    selectionTransaction(()=>{
      db.prepare('INSERT INTO boards VALUES(?,?)').run(id,title);
      if(d.parentId!=null)archive.layout.attach(id,d.parentId);
      if(project)db.prepare('INSERT INTO archive_projects VALUES(?,?)').run(id,project);
      if(category)db.prepare('INSERT INTO board_categories VALUES(?,?) ON CONFLICT(board) DO UPDATE SET category=excluded.category').run(id,category);
    });
    const created={id,title,...(d.parentId?{parentId:d.parentId}:{})};
    if(d.projectFolder){
      try{await archive.runSync(id);}catch{ return json(res,{...created,archiveWarning:'画布已建立，项目文件夹暂时无法完成归档。服务会自动重试。'},201); }
    }
    return json(res,created,201);
  }
  if(req.method==='POST' && p==='/api/clipboard'){
    const d=await read(req),b=board(d.board),x=number(d.x),y=number(d.y);
    const result=await importClipboard(mediaDir,(media,name,i)=>edit('粘贴素材',()=>add(b,{...media,name,title:string(path.parse(name).name),x:x+(i%3)*395,y:y+Math.floor(i/3)*310})));
    return json(res,result);
  }
  if(!write && p==='/api/open-audio/sources'){
    return json(res,await listOpenAudioSources(root,dataDir));
  }
  if(!write && p==='/api/open-audio/search'){
    const query=string(q.get('q'),200);
    if(!query)fail('请输入搜索关键词');
    const result=await searchOpenAudio(root,dataDir,{
      query,
      kind:q.get('kind')||'music',
      commercial:q.get('commercial')!=='0'&&q.get('commercial')!=='false',
      limit:q.get('limit')||10,
      sources:q.get('sources')||'',
      minSec:q.get('minSec'),
      maxSec:q.get('maxSec'),
    });
    return json(res,result);
  }
  if(!write && p==='/api/open-audio/stream'){
    return await streamOpenAudio(req,res,q.get('url')||'');
  }
  if(req.method==='POST' && p==='/api/open-audio/add'){
    const d=await read(req),b=board(d.board);
    const baseX=d.x===undefined||d.x===null||d.x===''?null:number(d.x);
    const baseY=d.y===undefined||d.y===null||d.y===''?0:number(d.y);
    const convertM4a=d.convertM4a!==false;
    let targets=[];
    if(d.track&&typeof d.track==='object')targets=[d.track];
    else if(d.trackId)targets=[{__idOnly:String(d.trackId)}];
    else if(d.query){
      const count=Math.max(1,Math.min(Number(d.count)||1,6));
      const found=await searchOpenAudio(root,dataDir,{
        query:string(d.query,200),
        kind:d.kind||'music',
        commercial:d.commercial!==false,
        limit:Math.max(count*3,8),
        sources:Array.isArray(d.sources)?d.sources.join(','):(d.sources||''),
        minSec:d.minSec,
        maxSec:d.maxSec,
      });
      targets=(found.results||[]).slice(0,count);
      if(!targets.length)fail('未找到符合条件的开源音频，请尝试更换关键词',404);
    }else fail('请提供 track、trackId 或 query');
    const added=[],errors=[];
    for(const item of targets){
      try{
        const dl=await downloadOpenAudioToMedia(root,dataDir,mediaDir,{
          track:item.__idOnly?null:item,
          trackId:item.__idOnly||item.id,
          convertM4a,
        });
        const t=dl.track||{};
        const idx=added.length;
        const x=baseX===null?null:baseX+(idx%3)*395;
        const y=baseX===null?baseY:baseY+Math.floor(idx/3)*260;
        const kindTag=t.kind==='sfx'?'音效':'配乐';
        const defaultTitle=string(`${kindTag} · ${t.title||path.parse(dl.name).name}`,160);
        const finalTitle=(targets.length===1&&d.title)?string(d.title,160):defaultTitle;
        const creditLines=[
          `来源：${t.provider_label||t.source||'开源音频'}`,
          `授权：${t.license_code||'CC'}${t.commercial_allowed?'（可商用）':'（仅非商）'}${t.attribution_required?' · 需署名':' · 免署名'}`,
          t.attribution_text?`署名：${t.attribution_text}`:'',
          t.page_url?`原页：${t.page_url}`:'',
        ].filter(Boolean).join('\n');
        const node=add(b,{
          ...dl.media,
          name:dl.name,
          title:finalTitle,
          text:creditLines,
          openAudio:{
            id:t.id||'',
            source:t.source||'',
            provider:t.provider_label||'',
            license:t.license_code||'',
            commercial:Boolean(t.commercial_allowed),
            attributionRequired:Boolean(t.attribution_required),
            attribution:t.attribution_text||'',
            pageUrl:t.page_url||'',
            durationSec:dl.durationSec??t.duration_sec??null,
          },
          x,y,
        });
        let creditNote=null;
        if(d.includeCreditNote){
          creditNote=add(b,{
            kind:'note',
            title:string(`版权署名 · ${t.title||finalTitle}`,160),
            text:creditLines,
            x:node.x+400,
            y:node.y,
          });
        }
        added.push({node,creditNote,track:t});
      }catch(err){
        errors.push(err.message);
      }
    }
    if(!added.length)fail(errors[0]||'开源音频下载失败',502);
    return json(res,{added,count:added.length,errors},201);
  }
  if(req.method==='POST' && p==='/api/upload'){
    const b=board(q.get('board')),name=string(q.get('name'),255),x=number(q.get('x'),null),y=number(q.get('y'));
    if(Number(req.headers['content-length'])>MAX)fail('单个文件上限为 2 GB',413);
    const token=req.headers['idempotency-key'];
    if(token&&!/^[a-f0-9]{64}$/.test(token))fail('导入标识无效');
    // Recheck after streaming so concurrent retries cannot create duplicate nodes.
    const uploaded=()=>token&&list(b).find(n=>n.importKey===token);
    const previous=uploaded();
    if(previous){req.resume();return json(res,previous);}
    const media=await storeMedia(mediaDir,req,extOf(name));
    const duplicate=uploaded();
    if(duplicate){await rm(path.join(mediaDir,media.file));return json(res,duplicate);}
    return json(res,edit('导入素材',()=>add(b,{...media,importKey:token,title:string(q.get('title')||path.parse(name).name),name,x,y})),201);
  }
  if(req.method==='POST' && p==='/api/note'){
    const d=await read(req);
    return json(res,edit('新建文本节点',()=>add(d.board,{kind:'note',title:string(d.title)||'创作便签',text:String(d.text??'').slice(0,20000),...noteDimensions(d,'note'),x:d.x,y:d.y})),201);
  }
  if(req.method==='POST' && p==='/api/generators'){
    const d=await read(req),b=board(d.board),options={...d.config};
    if((options.route==='wan-auto'||(!options.route&&!options.model))&&!keyReady&&evaReady)options.resolution??='720p';
    const cfg=config(options,{newNode:true});
    const inputs=d.inputs??[];
    resolvedInputs(b,cfg,inputs);
    return json(res,edit('新建生成节点',()=>add(b,{kind:'generator',title:string(d.title)||catalog[cfg.route].title||(cfg.route==='banana-upscale'?catalog[cfg.route].label:cfg.route==='music'?'音乐生成':cfg.route==='happywan'?'HappyWan 视频生成':cfg.route==='grs-happywan'?'HappyWan · GRS AI':'生成节点'),text:generatorText(cfg,d.text),config:cfg,inputs,x:d.x,y:d.y})),201);
  }
  const graph=p.match(/^\/api\/generators\/([\w-]+)(?:\/(inputs|run))?$/);
  if(graph){
    const d=await read(req);
    let n=get(graph[1]);
    if(n.kind!=='generator')fail('目标必须是生成节点');
    if(graph[2]==='run'&&req.method==='POST'){
      if(n.config.route==='stitch'){if(!imageUpscale)fail('本机拼图需要 macOS 图像组件或 FFmpeg');}
      else if(n.config.route==='speech'){if(!localSpeech)fail('本机配音需要 macOS 和 FFmpeg');}
      else if(catalog[n.config.route].provider==='compare'){if(!keyReady&&!evaReady)fail('请先配置 GRS AI 或 EVA 密钥');}
      else if(catalog[n.config.route].provider==='eva'){if(!evaReady)fail('请先在设置中配置 EVA API Key');}
      else if(catalog[n.config.route].retired)fail('直连已停用，请在参数中切换接口');
      else if(!keyReady)fail('请先配置 GRS AI 密钥');
      if(typeof d.runKey!=='string'||!/^[-\w]{8,100}$/.test(d.runKey))fail('需要本次执行的唯一标识');
      function checkRun(nodes){
        const children=nodes.filter(i=>i.parent===n.id);
        const previous=children.find(i=>i.runKey===d.runKey);
        if(previous)return previous;
        if(children.some(i=>['running','submitting'].includes(i.status)))fail('已有任务正在生成',409);
        if(d.version!==undefined&&d.version!==n.version)fail('节点已更新，请重新检查后运行',409);
      }
      let nodes=list(n.board),previous=checkRun(nodes),measured;
      if(previous)return json(res,previous);
      const last=latestOutput(n,nodes);
      // Older takes may predate stored dimensions. Measure only the preceding media.
      if(last?.file&&!last.mediaAspect&&['image','video'].includes(last.kind)){
        measured={file:last.file,aspect:await displayAspect(ffmpeg,path.join(mediaDir,last.file),last.kind)};
        n=get(n.id);nodes=list(n.board);previous=checkRun(nodes);
        if(previous)return json(res,previous);
      }
      const refs=resolvedInputs(n.board,n.config,n.inputs,true,n.id);
      const prompt=[...refs.filter(r=>r.role==='prompt').map(r=>r.node.text),n.text].filter(Boolean).join('\n\n').trim();
      // Save the chosen provider and model only on the output. A retry or restart
      // must always poll the same job, even if rates or credentials change.
      let input=n.config;
      if(compared.includes(input.route)){
        let seconds=0;
        if(input.route==='wan-auto'&&input.resolution==='720p'&&refs.some(r=>r.role==='video')){
          for(const {node,role} of refs)if(role==='video')seconds+=await durationOf(ffmpeg,path.join(mediaDir,node.file));
          nodes=list(n.board);previous=checkRun(nodes);
          if(previous)return json(res,previous);
          if(get(n.id).version!==n.version||refs.some(r=>get(r.node.id).version!==r.node.version))fail('素材发生变化，请重新核对',409);
        }
        const quote=videoQuote(input,refs,{grs:keyReady,eva:evaReady},seconds);
        if(!quote)fail('没有符合当前规格的已配置线路，请检查密钥、参考素材和参数');
        input=config({...input,route:quote.route,model:quote.model});
        validateInputs(input,refs,true);
      }
      const definition=catalog[input.route];
      const submitted=input.route==='stitch'?'':visualPrompt(n.board,definition.kind,prompt,input,refs.map(r=>r.role));
      // Imported boards can contain old MJ presets. Keep historical outputs immutable.
      if(n.config.route==='eva-banana'&&!prompt)fail('请描述画面或接入文本节点');
      const recipe=['midjourney','eva-banana','stitch','kling','muse',...evaVideo].includes(input.route)?config(input):input;
      const effective=eva.resolveStyle(recipe,mjDefaults.get(n.board),submitted);
      const styleSource=effective.route==='midjourney'?eva.styleSource(effective,nodes):null;
      if(['kling','muse',...evaVideo].includes(recipe.route)&&!videoPromptBody(prompt)&&!defaultFramePrompt(recipe,refs.map(r=>r.role)))
        fail('请写下镜头内容，或连接首帧图片');
      if(definition.provider==='eva')eva.preflight(effective,submitted);
      else if(n.config.route!=='stitch'&&!(catalog[n.config.route].kind==='video'?videoPromptBody(prompt):prompt))fail('请输入提示词，或接入一张有内容的便签');
      if(n.config.route==='speech'&&prompt.length>12000)fail('一次配音最多 12000 字，请拆成多个节点');
      const upscale=n.config.route==='banana-upscale';
      if(upscale&&!imageUpscale)fail('图像高清放大需要 macOS 图像处理组件或 FFmpeg');
      const output=selectionTransaction(()=>addOutput(n,{kind:catalog[n.config.route].kind,runKey:d.runKey,inputSnapshot:refs.map(r=>({source:r.node.id,role:r.role})),model:effective.model,config:effective,text:upscale?definition.defaultPrompt:submitted,...(upscale?{upscaleSource:refs[0].node.file}:{}),status:'submitting'},{nodes,measured}));
      void processJob(output,true,refs,styleSource);
      return json(res,output,202);
    }
    if(d.version!==undefined&&d.version!==n.version)fail('节点已更新，请重新打开',409);
    if(!graph[2]&&req.method==='PATCH'){
      const cfg=config(d.config??n.config),inputs=d.inputs??n.inputs;
      if(catalog[cfg.route].retired&&cfg.route!==n.config.route)fail('直连已停用，请选择 EVA 或 GRS AI');
      resolvedInputs(n.board,cfg,inputs,false,n.id);
      return json(res,edit('修改生成节点',()=>editNode(n,{title:string(d.title??n.title)||'生成节点',text:generatorText(cfg,d.text??n.text,catalog[n.config.route].kind),config:cfg,inputs})));
    }
    if(graph[2]==='inputs'&&['POST','DELETE'].includes(req.method)){
      const source=get(String(d.source)),kind=source.kind==='generator'?catalog[source.config.route].kind:source.kind;
      const route=catalog[n.config.route];
      const frames=route.klingReferences&&n.inputs.some(e=>e.role==='firstFrame'||e.role==='lastFrame');
      const role=d.role||(kind==='note'?'prompt':kind==='image'&&frames?
        (n.inputs.find(e=>e.source===source.id)?.role||(n.inputs.some(e=>e.role==='firstFrame')?'lastFrame':'firstFrame')):kind);
      const kept=n.inputs.filter(i=>i.source!==source.id||i.role!==role);
      if(req.method==='POST'&&kept.length===n.inputs.length)kept.push({source:source.id,role});
      else if(req.method==='POST')return json(res,n);
      resolvedInputs(n.board,n.config,kept,false,n.id);
      return json(res,edit(req.method==='POST'?'连接节点':'断开连线',()=>patch(n.id,{inputs:kept})));
    }
  }
  if(req.method==='POST' && p==='/api/generate'){
    const d=await read(req),b=board(d.board);
    const routes={'nano-banana-2':'banana','nano-banana-3':'banana','gpt-image-2':'gpt','wan-3.0':'wan','happywan':'grs-happywan'};
    const route=Object.hasOwn(routes,d.model)?routes[d.model]:null;
    if(!keyReady)fail('请先配置 GRS AI 密钥');
    if(!route)fail('请选择模型并填写提示词');
    const video=catalog[route].kind==='video';
    const prompt=string(video?videoPromptBody(d.prompt):d.prompt,12000);
    if(!prompt)fail('请选择模型并填写提示词');
    if(!d.ratio)fail('比例无效');
    if(video&&(!Number.isInteger(d.duration)||!d.resolution))fail('视频参数无效');
    const cfg=config({route,model:d.model,ratio:d.ratio,resolution:d.resolution,duration:d.duration,cinemaSkill:d.cinemaSkill},{newNode:true});
    const ref=d.parent?get(d.parent):null;
    if(ref&&(ref.board!==b||ref.kind!=='image'||!ref.file||ref.size>20*1024**2))fail('请选择本画布中 20 MB 以内的参考图');
    const n=add(b,{kind:video?'video':'image',model:d.model,config:cfg,text:visualPrompt(b,video?'video':'image',prompt,cfg,ref?['image']:[]),title:string(d.title||prompt,65),ratio:d.ratio,duration:video?d.duration:undefined,resolution:video?d.resolution:undefined,parent:ref?.id,x:d.x,y:d.y,status:'submitting'});
    void processJob(n,true);
    return json(res,n,202);
  }
  const nodePath=p.match(/^\/api\/nodes\/([\w-]+)(\/trim|\/audio|\/reveal)?$/);
  if(nodePath){
    const n=get(nodePath[1]);
    if(req.method==='POST'&&nodePath[2]==='/reveal'){
      if(!projectFolders)fail('系统不支持打开本机目录');
      // Resolve only stored nodes. A generator or desk may have several completed outputs.
      const target=['generator','desk'].includes(n.kind)
        ? list(n.board).findLast(c=>c.parent===n.id&&c.file&&(!c.status||c.status==='ready'))??n
        : n;
      const file=await new Promise((resolve,reject)=>execFile(python,
        [path.join(root,'project_archive.py'),'locate-node',target.id],{env:{...process.env,ZTV_DATA:dataDir}},
        (error,stdout,stderr)=>error?reject(Error(stderr.trim()||'无法定位素材文件')):resolve(stdout.trimEnd())));
      await revealPath(file,true);
      return json(res,{opened:true});
    }
    if(req.method==='POST'&&nodePath[2]==='/audio'){
      if(n.kind!=='video'||!n.file)fail('请选择已就绪的视频');
      const previous=list(n.board).find(i=>i.parent===n.id&&i.extractedAudio);
      if(previous)return json(res,previous);
      if(work.has(n.id))fail('音轨正在处理中',409);
      work.add(n.id);
      try{
        const media=await extractAudio(ffmpeg,mediaDir,n);
        try{
          const current=get(n.id),nodes=list(n.board),x=current.x+405;
          let y=current.y;
          while(nodes.some(i=>Math.abs(i.x-x)<355&&Math.abs(i.y-y)<275))y+=295;
          return json(res,edit('提取音轨',()=>add(n.board,{...media,title:current.title+' · 音轨',parent:n.id,extractedAudio:true,x,y})),201);
        }catch(e){await rm(path.join(mediaDir,media.file),{force:true});throw e;}
      }finally{work.delete(n.id);}
    }
    if(req.method==='POST' && nodePath[2]==='/trim'){
      if(n.kind!=='video'||!n.file)fail('请选择视频');
      const d=await read(req),start=number(d.start),end=number(d.end);
      const media=await trimVideo(ffmpeg,mediaDir,n,start,end);
      return json(res,edit('裁剪片段',()=>add(n.board,{...media,title:n.title+' · 裁剪',parent:n.id,x:n.x+396,y:n.y,text:start+'–'+end+' 秒'})),201);
    }
    if(!nodePath[2] && req.method==='PATCH'){
      const d=await read(req),current=get(n.id),attrs=noteDimensions(d,current.kind);
      if(d.version!==undefined&&d.version!==current.version)fail('节点已更新，请重新打开后编辑',409);
      for(const k of ['x','y'])if(k in d)attrs[k]=number(d[k]);
      if('title' in d){attrs.title=string(d.title);if(!attrs.title)fail('请输入名称');}
      if('text' in d)attrs.text=current.kind==='generator'&&(current.config.route==='banana-upscale'||catalog[current.config.route]?.promptLimit)?generatorText(current.config,d.text):current.kind==='generator'&&catalog[current.config.route]?.kind==='video'?videoPrompt(d.text,20000):string(d.text,20000);
      return json(res,edit('width' in attrs||'height' in attrs?'调整节点大小':'修改节点',()=>editNode(current,attrs)));
    }
    if(!nodePath[2] && req.method==='DELETE'){
      edit('删除节点',()=>selectionTransaction(()=>removeNodes(n.board,new Set([n.id]))));
      return json(res,{ok:true});
    }
  }
  fail('未找到',404);
 } catch(e) {
   if(!res.headersSent&&!res.destroyed)json(res,{error:e.code==='ENOENT'?'未找到文件':string(e.message,350)},e.status||(e.code==='ENOENT'?404:400));
 }
});
server.listen(port,'127.0.0.1',()=>console.log('重子工作台  http://127.0.0.1:'+port));
function stopService(){
  restarting=true;
  server.close(async()=>{
    while(work.size||activeWrites||vibe.busy()||optimizations.busy())await delay(100);
    process.exit(0);
  });
}
process.on('SIGTERM',()=>{if(!restarting)stopService();});

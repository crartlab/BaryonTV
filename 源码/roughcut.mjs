import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {mkdtemp, rename, rm, stat, writeFile} from 'node:fs/promises';

const run = promisify(execFile);
const sizes = new Map([['16:9',[1280,720]], ['9:16',[720,1280]], ['1:1',[720,720]]]);
const fps = 25;

function fail(message, status=400) {
  throw Object.assign(new Error(message), {status});
}

export async function describeMedia(exe, file, kind='video') {
  if (!exe) fail('视频粗剪需要本机 FFmpeg');
  const probe = await run(exe, ['-hide_banner','-i',file], {timeout:30000}).catch(error => error);
  const log = probe.stderr || '';
  const match = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(log);
  if (!match || !(kind==='audio' ? /Stream #.*Audio:/ : /Stream #.*Video:/).test(log)) fail('无法读取素材时长或轨道');
  return {
    duration: Number(match[1])*3600 + Number(match[2])*60 + Number(match[3]),
    audio: /Stream #.*Audio:/.test(log)
  };
}

function time(value, fallback) {
  if (value == null || value === '') return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) fail('时间须为非负秒数');
  return value;
}

export async function renderMovie(exe, folder, ratio, shots, cues = []) {
  if (!exe) fail('导出粗剪需要本机 FFmpeg');
  const temp = await mkdtemp(path.join(folder,'.roughcut-'));
  const [width,height] = sizes.get(ratio);
  const render = args => run(exe, ['-nostdin','-hide_banner','-loglevel','error','-abort_on','empty_output_stream',...args], {cwd:temp,timeout:1800000});
  try {
    const segments = [];
    for (const [index,shot] of shots.entries()) {
      const {node, start, duration, audio} = shot;
      const frames = Math.max(1, Math.round(duration*fps));
      const image = node.kind === 'image';
      const file = 'shot-'+index+'.mov';
      const args = start ? ['-ss',String(start)] : [];
      args.push('-i',path.join(folder,node.file));
      if (!audio) args.push('-f','lavfi','-i','anullsrc=r=48000:cl=stereo');
      const vf = [
        ...(image ? ['loop=loop=-1:size=1:start=0','settb=1/25','setpts=N'] : ['setpts=PTS-STARTPTS']),
        'scale=w=\'max(2,trunc(min('+width+','+height+'*dar)/2)*2)\':h=\'max(2,trunc(min('+height+','+width+'/dar)/2)*2)\'',
        'setsar=1','pad='+width+':'+height+':(ow-iw)/2:(oh-ih)/2:black',
        'tpad=stop_mode=clone:stop_duration='+String(frames/fps),'fps='+fps
      ].join(',');
      try {
        await render([...args,'-map','0:V:0','-map',audio?'0:a:0':'1:a:0','-vf',vf,
          '-af','aresample=48000:async=1:first_pts=0,volume='+String(shot.gain ?? 1)+',apad','-ac','2','-ar','48000',
          '-t',String(frames/fps),'-c:v','libx264','-preset','veryfast','-crf','19',
          '-pix_fmt','yuv420p','-c:a','pcm_s16le',file]);
      } catch { fail('第 '+(index+1)+' 镜「'+node.title+'」渲染失败，请检查素材是否可解码'); }
      segments.push("file '"+file+"'");
    }
    await writeFile(path.join(temp,'shots.txt'),segments.join('\n')+'\n');
    const mix = ['-f','concat','-safe','1','-i','shots.txt'];
    const length = shots.reduce((sum,shot)=>sum+Math.max(1,Math.round(shot.duration*fps)),0)/fps;
    const audible = cues.filter(cue=>cue.at<length && cue.gain>0);
    if (audible.length) {
      const filters = [];
      for (const [i,cue] of audible.entries()) {
        const span = Math.min(cue.end-cue.start,length-cue.at);
        mix.push('-ss',String(cue.start),'-t',String(span),'-i',path.join(folder,cue.node.file));
        filters.push('['+(i+1)+':a:0]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS,volume='+cue.gain+
          ',adelay='+Math.round(cue.at*1000)+':all=1[a'+i+']');
      }
      const pads = audible.map((_,i)=>'[a'+i+']').join('');
      filters.push('[0:a:0]'+pads+'amix=inputs='+(1+audible.length)+':duration=first:normalize=0[mix]');
      mix.push('-filter_complex',filters.join(';'),'-map','0:v:0','-map','[mix]');
    } else mix.push('-map','0:v:0','-map','0:a:0');
    await render([...mix,'-c:v','copy','-c:a','aac','-b:a','160k','-movflags','+faststart','output.mp4']);
    const file = randomUUID()+'.mp4';
    const output = path.join(temp,'output.mp4');
    const {size} = await stat(output);
    await rename(output,path.join(folder,file));
    return {file, size, kind:'video'};
  } finally { await rm(temp,{recursive:true,force:true}); }
}

export function roughCuts({db, mediaDir, ffmpeg, get, list, add}) {
  db.exec('CREATE TABLE IF NOT EXISTS roughcuts(board TEXT PRIMARY KEY REFERENCES boards(id), version INTEGER NOT NULL, body TEXT NOT NULL)');
  const read = db.prepare('SELECT version,body FROM roughcuts WHERE board=?');
  const write = db.prepare('INSERT INTO roughcuts VALUES(?,?,?) ON CONFLICT(board) DO UPDATE SET version=excluded.version,body=excluded.body');
  const running = new Map();

  function draft(board) {
    const row = read.get(board);
    return row ? {...JSON.parse(row.body),version:row.version} : {version:0,ratio:'16:9',clips:[]};
  }
  function persist(board, version, ratio, clips) {
    write.run(board,version,JSON.stringify({ratio,clips}));
    return {version,ratio,clips};
  }
  function checkVersion(board, version) {
    const current = draft(board);
    if (version !== current.version) fail('粗剪草稿已变化，请重新打开后编辑',409);
    return current;
  }
  async function resolve(board, clips) {
    if (!Array.isArray(clips)) fail('需要有序镜头列表');
    const shots = [], probes = new Map();
    for (const clip of clips) {
      if (!clip || typeof clip.source !== 'string') fail('镜头缺少来源');
      const node = get(clip.source);
      if (node.board!==board || !node.file || !['image','video'].includes(node.kind)) fail('请选择当前画布中的图片或视频');
      if (node.kind==='image') {
        const duration = time(clip.duration,3);
        if (duration<1/fps) fail('图片至少停留一帧（0.04 秒）');
        shots.push({node,start:0,duration,audio:false,clip:{source:node.id,duration}});
      } else {
        if (!probes.has(node.file)) probes.set(node.file,await describeMedia(ffmpeg,path.join(mediaDir,node.file)));
        const {duration,audio} = probes.get(node.file);
        const start = time(clip.start,0), end = time(clip.end,duration);
        if (end>duration || end-start<1/fps-1e-8) fail('请检查「'+node.title+'」的入出点，视频时长 '+duration+' 秒');
        shots.push({node,start,duration:end-start,audio,clip:{source:node.id,start,end}});
      }
    }
    return shots;
  }
  async function saveDraft(board, data) {
    checkVersion(board,data.version);
    if (!sizes.has(data.ratio)) fail('请选择支持的画幅');
    const shots = await resolve(board,data.clips);
    const current = checkVersion(board,data.version);
    for (const shot of shots) get(shot.node.id);
    const clips = shots.map(shot=>shot.clip);
    if (current.ratio===data.ratio && JSON.stringify(current.clips)===JSON.stringify(clips)) return current;
    return persist(board,current.version+1,data.ratio,clips);
  }
  function exportDraft(board, version) {
    const current = checkVersion(board,version);
    if (!current.clips.length) fail('请先添加至少一个镜头');
    const existing = list(board).find(node=>node.roughcut?.version===version);
    if (existing) return existing;
    const key = board+'/'+version;
    if (running.has(key)) return running.get(key);
    const job = (async()=>{
      const shots = await resolve(board,current.clips);
      const media = await renderMovie(ffmpeg,mediaDir,current.ratio,shots);
      try {
        return add(board,{...media,title:'粗剪 · 版本 '+version,roughcut:current,
          text:current.clips.length+' 镜 · '+current.ratio+' · 25 fps'});
      } catch (error) {
        await rm(path.join(mediaDir,media.file),{force:true});
        throw error;
      }
    })().finally(()=>running.delete(key));
    running.set(key,job);
    return job;
  }
  function removeSources(board, sources) {
    const current=draft(board);
    const clips=current.clips.filter(clip=>!sources.has(clip.source));
    if (clips.length!==current.clips.length) persist(board,current.version+1,current.ratio,clips);
  }
  return {draft,saveDraft,exportDraft,removeSources};
}

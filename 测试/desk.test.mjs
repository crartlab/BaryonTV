import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {findFFmpeg} from '../源码/media.mjs';
import {editDesks} from '../源码/edit-desk.mjs';
import {writeJianyingDraft} from '../源码/jianying-draft.mjs';
import {audioPair,detachAudio,placeClips,rejoinAudio,snapEdit,timeline} from '../源码/public/desk-timeline.js';

const clip=(at,end=1)=>({source:'v',start:0,end,at,limit:4,gain:.7,hasOriginalAudio:true});

test('自由轨吸附首尾，优先同轨接缝，允许跨轨、裁剪和临时关闭',()=>{
  for(const kind of ['picture','voice','music']){
    const cut={picture:[],voice:[],music:[],lanes:[{id:'lane-other',kind:'voice',clips:[clip(1.04)]}]};
    cut[kind]=[clip(0),clip(1.8),clip(4)];
    const plan=timeline(cut),item=plan.rows.find(r=>r.id===kind).items[1];
    const edit=(time,options={})=>snapEdit(plan,item,kind,time,{tolerance:.08,...options});
    assert.deepEqual(edit(1.047,{playhead:1.04}),{time:1,guide:1});
    assert.deepEqual(edit(.96),{time:1,guide:1});
    assert.deepEqual(edit(2.95),{time:3,guide:4});
    assert.deepEqual(edit(1.77),{time:1.76,guide:null});
    assert.deepEqual(edit(1.05,{tolerance:0}),{time:1.04,guide:null});
    assert.deepEqual(edit(1.04,{edge:'in'}),{time:1,guide:1});
    assert.deepEqual(edit(3.94,{edge:'out'}),{time:4,guide:4});
    assert.deepEqual(edit(3.94,{edge:'out',max:3.96}),{time:3.96,guide:null});
    assert.deepEqual(edit(2.09),{time:2.04,guide:2.04});
    assert.deepEqual(edit(3.34,{playhead:3.4}),{time:3.4,guide:3.4});
  }
});

test('分离保留原声增益和淡化，画面剪接不带动声音，重新关联只接受唯一同步片段',()=>{
  const cut=placeClips({picture:[clip(0),{...clip(2),audioIn:.2,audioOut:.12,fadeIn:.24}],voice:[],music:[],linkedTracks:['picture']});
  const c=cut.picture[1];
  detachAudio(cut,'picture',[c]);
  const a=cut.lanes[0].clips[0];
  assert.equal(a.at,1);assert.equal(a.gain,.7);assert.equal(a.audioIn,.2);assert.equal(a.fadeIn,undefined);
  assert.equal(c.gain,0);assert.equal(c.audioIn,undefined);assert.equal(c.fadeIn,.24);
  cut.picture[0].end=.48;placeClips(cut);
  assert.equal(c.at,.48);assert.equal(a.at,1);assert.equal(audioPair(cut,c),undefined);
  a.at=.48;a.end=.8;assert.equal(audioPair(cut,a),undefined);
  a.end=1;a.gain=.45;
  cut.lanes[0].clips.push({...a});assert.equal(audioPair(cut,c),undefined);cut.lanes[0].clips.pop();
  rejoinAudio(cut,audioPair(cut,a));
  assert.equal(c.gain,.45);assert.equal(c.audioOut,.12);assert.equal(c.detached,undefined);
  assert.equal(cut.lanes.length,0);assert.equal(timeline(cut).sounds.length,0);
});

const ffmpeg=await findFFmpeg();
test('分离原声可独立保存，预览、成片与剪映草稿保留声音位置且不重复播放',{skip:!ffmpeg},async()=>{
  const tmp=await mkdtemp(join(tmpdir(),'desk-audio-')),mediaDir=join(tmp,'media');
  const ff=(...args)=>execFileSync(ffmpeg,['-v','error',...args],{cwd:mediaDir});
  try{
    await mkdir(mediaDir);
    ff('-f','lavfi','-i','color=blue:s=128x72:d=2','-f','lavfi','-i','sine=frequency=550:duration=2','-c:v','libx264','-c:a','aac','v.mp4');
    ff('-i','v.mp4','-an','-c','copy','silent.mp4');
    const nodes={v:{id:'v',board:'b',file:'v.mp4',kind:'video'},s:{id:'s',board:'b',file:'silent.mp4',kind:'video'}};
    const get=id=>nodes[id];
    const api=editDesks({mediaDir,ffmpeg,get,list:()=>Object.values(nodes),patch:(id,x)=>nodes[id]={...get(id),...x},
      add:(board,data)=>nodes[data.kind]={id:data.kind,board,...data}});
    const desk=await api.create('b',{sources:['v']});
    const cut=structuredClone(desk.cut);
    detachAudio(cut,'picture',cut.picture);
    const a=cut.lanes[0].clips[0];
    Object.assign(a,{at:.64,start:.2,end:1,gain:.8,audioIn:.08});
    cut.picture[0].gain=1;
    await assert.rejects(api.entry('b','s','voice',a,desk.id),/没有可分离/);
    await assert.rejects(api.entry('b','v','music',{},desk.id),/类型不匹配/);
    const saved=await api.save(desk.id,cut);
    assert.equal(saved.cut.picture[0].gain,0);assert.equal(saved.inputs.length,1);
    assert.equal(saved.cut.lanes[0].originalFor,'picture');
    const preview=await api.preview(desk.id,saved.cut.revision,false);
    const film=await api.output(desk.id,saved.cut.revision);
    for(const file of [join(tmp,'timeline-previews',preview.url.split('/').pop()),film.file]){
      const audio=ff('-i',file,'-map','0:a:0','-ac','1','-ar','16000','-f','s16le','-');
      const peak=from=>{
        let max=0;for(let i=from;i<from+3200;i++)max=Math.max(max,Math.abs(audio.readInt16LE(i*2)));
        return max;
      };
      assert.ok(peak(3200)<20);assert.ok(peak(14400)>1000);assert.ok(peak(26000)<20);
    }
    const result=await writeJianyingDraft({root:tmp,desk:saved,source:get,mediaDir,ffmpeg});
    const draft=JSON.parse(await readFile(join(result.folder,'draft_info.json'),'utf8'));
    const sound=draft.tracks.find(t=>t.type==='audio'&&t.segments.length).segments[0];
    assert.equal(draft.tracks[0].segments[0].volume,0);assert.equal(draft.materials.audios.length,1);
    assert.equal(sound.material_id,draft.materials.audios[0].id);assert.equal(sound.volume,.8);
    assert.equal(sound.source_timerange.start,200000);assert.equal(sound.target_timerange.start,640000);
    assert.equal(sound.target_timerange.duration,800000);
    assert.ok((await readFile(draft.materials.audios[0].path)).length>0);
    const audioCut=await api.save(desk.id,{...saved.cut,picture:[]});
    assert.equal(audioCut.inputs.length,1);assert.equal(timeline(audioCut.cut).duration,1.44);
    assert.equal(api.prune(audioCut,new Set(['v'])).inputs.length,0);
  }finally{await rm(tmp,{recursive:true,force:true});}
});

export const fps=25;
export const maxGain=2;
export const snap=value=>Math.round(value*fps)/fps;
export const span=c=>snap(c.end-c.start);
export const names={picture:'画面',voice:'音效',music:'音乐'};
export const baseKeys=Object.keys(names);
export const deskSize={width:780,height:500,minWidth:380,maxWidth:1800,minHeight:320,maxHeight:1200};
export function lanes(cut){
  return [...baseKeys.map(kind=>({id:kind,kind,clips:cut[kind]})),...(cut.lanes||[]).map(l=>({...l}))];
}
export function isLinked(cut,id){return cut.linkedTracks?.includes(id)===true;}
// The linked waveform is a view of the picture clip. Only detached audio
// needs a separate clip, still referring to the same immutable source file.
export function detachAudio(cut,track,clips){
  if(!clips.length)return;
  let row=cut.lanes?.find(l=>l.originalFor===track&&!isLinked(cut,l.id));
  if(!row){
    if((cut.lanes?.length??0)>=60)throw Error('附加轨道已满，请先移除空轨道');
    row={id:'lane-'+crypto.randomUUID(),kind:'voice',originalFor:track,clips:[]};
    (cut.lanes??=[]).push(row);
  }
  const index=row.clips.length;
  for(const c of clips){
    const {source,at,start,end,limit,gain,audioIn,audioOut}=c;
    row.clips.push({source,at,start,end,limit,gain,audioIn,audioOut,audioOnly:true});
    c.detached=true;c.gain=0;
    delete c.audioIn;delete c.audioOut;
  }
  return {id:row.id,index};
}
// Never overwrite an independent trim or guess between duplicate takes.
export function audioPair(cut,selected){
  if(!selected?.detached&&!selected?.audioOnly)return;
  let picture,sound;
  for(const row of lanes(cut)){
    for(const c of row.clips){
      if(c.source!==selected.source||c.at!==selected.at||c.start!==selected.start||c.end!==selected.end)continue;
      if(c.detached){if(picture)return;picture={row,c};}
      if(c.audioOnly){if(sound)return;sound={row,c};}
    }
  }
  if(picture&&sound)return {picture,sound};
}
export function rejoinAudio(cut,{picture,sound}){
  const {gain,audioIn,audioOut}=sound.c;
  Object.assign(picture.c,{gain,audioIn,audioOut});
  delete picture.c.detached;
  sound.row.clips.splice(sound.row.clips.indexOf(sound.c),1);
  if(sound.row.originalFor&&!sound.row.clips.length){
    cut.lanes=cut.lanes.filter(l=>l.id!==sound.row.id);
    cut.linkedTracks=cut.linkedTracks?.filter(id=>id!==sound.row.id);
  }
  return {id:picture.row.id,index:picture.row.clips.indexOf(picture.c)};
}

// Compare the moving edges in screen space before rounding to a frame.
// A clean join on the destination track outranks a nearby cut on another track.
export function snapEdit(plan,item,track,time,{edge,playhead,tolerance,min=0,max=86400}){
  const width=edge?0:span(item);
  let best,guide=null,value=time;
  function consider(target,offset,priority){
    const candidate=snap(target-offset);
    if(candidate<min||candidate>max)return;
    const distance=Math.abs(candidate-time);
    if(distance>tolerance||best&&(priority>best.priority||priority===best.priority&&distance>=best.distance))return;
    best={priority,distance};value=candidate;guide=target;
  }
  if(tolerance>0){
    for(const row of plan.rows){
      const same=row.id===track;
      for(const c of row.items){
        if(c.key===item.key)continue;
        if(edge!=='out')consider(c.finish,0,same?0:1);
        if(edge!=='in')consider(c.time,width,same?0:1);
        if(!same){
          if(edge!=='out')consider(c.time,0,1);
          if(edge!=='in')consider(c.finish,width,1);
        }
      }
    }
    consider(0,0,1);
    if(Number.isFinite(playhead)){
      consider(playhead,0,1);
      if(width)consider(playhead,width,1);
    }
  }
  return {time:snap(Math.min(max,Math.max(min,value))),guide};
}
function clipTime(c,linked,cursor){return linked?cursor:(c.at??cursor);}
// Old main-track clips only recorded their order. Materialize positions before
// editing them so moving, trimming or deleting one cannot shift its neighbours.
export function placeClips(cut){
  for(const row of lanes(cut)){
    const linked=isLinked(cut,row.id);
    let cursor=0;
    for(const c of row.clips){
      c.at=clipTime(c,linked,cursor);cursor=snap(c.at+span(c));
    }
  }
  return cut;
}
export function timeline(cut){
  const rows=lanes(cut),picture=[],sounds=[];
  let extent=0,pictureEnd=0;
  for(const row of rows){
    let cursor=0;
    row.items=row.clips.map((clip,index)=>{
      const time=clipTime(clip,isLinked(cut,row.id),cursor);
      const finish=snap(time+span(clip));
      const item={...clip,time,finish,key:row.id+'-'+index,track:row.id,kind:row.kind,index};
      cursor=finish;extent=Math.max(extent,finish);
      if(row.kind==='picture'){picture.push(item);pictureEnd=Math.max(pictureEnd,finish);}
      else sounds.push(item);
      return item;
    });
  }
  return {rows,picture,sounds,extent,duration:pictureEnd||extent,ratio:cut.ratio,masterGain:cut.masterGain??1};
}
export function envelope(elapsed,duration,fadeIn=0,fadeOut=0){
  return Math.max(0,Math.min(1,fadeIn?elapsed/fadeIn:1,fadeOut?(duration-elapsed)/fadeOut:1));
}
export function clock(seconds){
  const f=Math.max(0,Math.round(seconds*fps));
  return [Math.floor(f/1500),Math.floor(f/25)%60,f%25].map(v=>String(v).padStart(2,'0')).join(':');
}

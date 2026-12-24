import {deskSize} from './desk-timeline.js';

// The 25 px label and two 1 px insets are outside the media surface.
export function mediaBounds(node,measuredAspect,parentRatio){
  const [w,h]=String(node.ratio||node.config?.ratio||parentRatio||'').split(':').map(Number);
  const aspect=measuredAspect||node.mediaAspect||(w>0&&h>0?w/h:16/9);
  const video=node.kind==='video';
  const width=video?Math.min(340,420*aspect):Math.min(340,Math.max(100,300*aspect));
  return {width,height:27+Math.min(video?420:300,(width-2)/aspect),aspect};
}

export function latestOutput(generator,nodes){
  let latest;
  for(const n of nodes){
    if(n.parent===generator.id&&n.outputNumber&&(!latest||n.outputNumber>latest.outputNumber))latest=n;
  }
  return latest;
}

function cardBounds(n,measured){
  if(n.kind==='image'||n.kind==='video')return mediaBounds(n,measured?.file===n.file?measured?.aspect:undefined);
  if(n.kind==='desk')return {width:n.width??deskSize.width,height:27+(n.height??deskSize.height)};
  if(n.kind==='note')return {width:n.width??340,height:28+(Number.isFinite(n.height)?n.height:216)};
  return {width:340,height:n.kind==='generator'?178:150};
}

const gap=64;
export function outputPosition(generator,output,nodes,measured,batchPrevious){
  const visual=output.kind==='image'||output.kind==='video';
  // Start each visual run at the generator. Only siblings from the same response
  // follow an explicit anchor, even if the user moved the pending card.
  const anchor=batchPrevious||(!visual&&latestOutput(generator,nodes))||generator;
  const {width,height}=cardBounds(output);
  let x=anchor.x+Math.ceil(cardBounds(anchor,measured).width)+gap;
  const y=anchor.y;
  const slide=visual?40:0,clearance=visual?8:24;
  const obstacles=[];
  for(const n of nodes){
    if(n.id===anchor.id||n.y>=y+height+slide+clearance)continue;
    const box=cardBounds(n,measured),right=n.x+box.width,bottom=n.y+box.height;
    if(bottom+clearance<=y-slide||right<=x)continue;
    obstacles.push({left:n.x,right,top:n.y,bottom});
  }
  obstacles.sort((a,b)=>a.left-b.left);
  // A tall card one row above may graze the label. Prefer a small vertical
  // adjustment in that column over skipping an entire row of thumbnails.
  for(let i=0;i<obstacles.length;){
    let low=y-slide,high=y+slide,next=Infinity;
    for(let j=i;j<obstacles.length;j++){
      const box=obstacles[j];
      if(box.left>=x+width+(visual?0:gap))break;
      if(box.right<=x)continue;
      if(box.bottom+clearance<=low||box.top>=high+height+clearance)continue;
      if(box.top<y)low=Math.max(low,Math.ceil(box.bottom+clearance));
      else high=Math.min(high,Math.floor(box.top-height-clearance));
      // A neighboring row can limit the vertical adjustment without blocking
      // the original y. Its right edge must not change the horizontal spacing.
      if(box.top<y+height+clearance&&box.bottom+clearance>y)next=Math.min(next,box.right);
      if(low>high)break;
    }
    if(low<=high)return {x,y:Math.max(low,Math.min(y,high))};
    x=Math.ceil(next)+gap;
    while(i<obstacles.length&&obstacles[i].right<=x)i++;
  }
  return {x,y};
}

// The editor and both local renderers agree on orientation, cell order and fitting.
export const gridCounts={strip:0,grid3:3,grid4:4,grid6:6};
export function stitchOptions(raw={}){
 const d=typeof raw==='string'?{direction:raw}:raw;
 const ratio=d.ratio??'16:9',layout=d.layout??'strip',fit=d.fit??'contain';
 if(!['16:9','9:16','auto'].includes(ratio))throw Error('拼图画幅无效');
 if(!Object.hasOwn(gridCounts,layout)||typeof layout!=='string')throw Error('拼图布局无效');
 if(!['contain','cover'].includes(fit))throw Error('拼图填充方式无效');
 if(!['horizontal','vertical'].includes(d.direction??'horizontal'))throw Error('拼图方向无效');
 // Recipes predating the ratio control were always rendered as a horizontal strip.
 const direction=d.ratio==null||(layout==='grid4'&&ratio!=='auto')?'horizontal':d.direction??(ratio==='9:16'?'vertical':'horizontal');
 return {ratio,layout,direction,fit:ratio==='auto'||layout==='strip'?'contain':fit};
}
export function gridShape({layout,direction}){
 const count=gridCounts[layout];
 if(!count)return null;
 const columns=layout==='grid4'?2:direction==='horizontal'?3:count/3;
 return {columns,rows:count/columns,count};
}
export function stitchLabel(config){
 const opts=stitchOptions(config),grid=gridShape(opts);
 if(grid&&opts.ratio==='auto')return grid.count+' 宫格 · '+(opts.direction==='vertical'?'竖向':'横向')+'直拼 · 保留透明';
 if(grid)return grid.count+' 宫格 · '+grid.columns+' 列 × '+grid.rows+' 行 · '+(opts.fit==='cover'?'居中裁切':'完整显示');
 return (opts.direction==='vertical'?'竖向等宽':'横向等高')+(opts.ratio==='auto'?' · 无底直拼':' · 居中补白');
}
export function stitchIssue(config,length){
 const count=gridCounts[config.layout];
 if(count&&count!==length)return count+' 宫格还需'+(length<count?'接入 '+(count-length):'断开 '+(length-count))+' 张图片';
 return length<2||length>12?'拼图需要 2 至 12 张图片':'';
}
const budget=48e6, maxUnit=Math.floor(Math.sqrt(budget/144));
const sum=values=>values.reduce((a,b)=>a+b,0);

// Each row fills one unit of width. In vertical mode the caller transposes
// both the input dimensions and the resulting rectangles, preserving order.
export function stitchBands(factors,grid,direction){
 const span=direction==='vertical'?grid.rows:grid.columns;
 return Array.from({length:grid.count/span},(_,i)=>{
  const start=i*span,weights=factors.slice(start,start+span);
  return {start,weights,depth:1/sum(weights)};
 });
}

function naturalGrid(sizes,grid,direction){
 const bands=stitchBands(sizes.map(s=>s.width/s.height),grid,direction);
 // Align the rows at the largest common width that needs no enlargement.
 // Round shared edges, not individual tile widths, so every pixel is covered.
 const limits=bands.map(({start,weights})=>Math.min(...weights.map((_,i)=>sizes[start+i].height)));
 const heights=width=>bands.map(({depth},i)=>Math.min(limits[i],Math.max(1,Math.round(width*depth))));
 let lo=0,hi=Math.min(16384,...bands.map(({depth},i)=>Math.round(limits[i]/depth)));
 while(lo<hi){
  const mid=Math.ceil((lo+hi)/2),h=sum(heights(mid));
  if(h<=16384&&mid*h<=budget)lo=mid;else hi=mid-1;
 }
 const width=lo,slots=[],rows=heights(width);
 let y=0;
 bands.forEach(({weights,depth},row)=>{
  if(width<weights.length)throw Error('图片比例差异过大，无法无缝直拼');
  let x=0,edge=0;
  const h=rows[row];
  weights.forEach((weight,i)=>{
   edge+=weight;
   const remaining=weights.length-i-1;
   const end=remaining?Math.min(width-remaining,Math.max(x+1,Math.round(edge*depth*width))):width;
   slots.push({x,y,w:end-x,h});
   x=end;
  });
  y+=h;
 });
 return {width,height:y,slots};
}

// Transpose once for vertical strips so rounding can never create a seam.
function stripLayout(sizes,ratio){
 const factors=sizes.map(s=>s.width/s.height);
 const natural=ratio==='auto';
 const [a,b]=natural?[1,1]:ratio.split(':').map(Number);
 const limit=natural?16384:maxUnit*a;
 const widthsAt=h=>factors.map(r=>Math.max(1,Math.round(h*r)));
 const fits=h=>{
  const length=sum(widthsAt(h));
  return length<=limit&&length*h<=budget;
 };
 let h=Math.min(natural?limit:maxUnit*b,...sizes.map(s=>s.height));
 if(!fits(h)){
  let lo=0,hi=h;
  while(lo<hi){
   const mid=Math.ceil((lo+hi)/2);
   if(fits(mid))lo=mid;else hi=mid-1;
  }
  h=lo;
 }
 if(h<1)throw Error('拼图过长，请减少图片或检查原图比例');
 const widths=widthsAt(h),length=sum(widths);
 const unit=Math.ceil(Math.max(length/a,h/b));
 const width=natural?length:unit*a,height=natural?h:unit*b;
 const y=Math.floor((height-h)/2);
 let x=Math.floor((width-length)/2);
 const slots=widths.map(w=>{
  const slot={x,y,w,h};
  x+=w;
  return slot;
 });
 return {width,height,slots};
}

export function stitchLayout(sizes,raw={}){
 const opts=stitchOptions(raw),issue=stitchIssue(opts,sizes.length);
 if(issue)throw Error(issue);
 if(sizes.some(s=>![s.width,s.height].every(v=>Number.isSafeInteger(v)&&v>0)))throw Error('无法读取原图尺寸');
 const {ratio,direction,fit}=opts;
 const grid=gridShape(opts);
 if(!grid||ratio==='auto'){
  const arrange=(items,shape)=>grid&&grid.count!==3?naturalGrid(items,grid,direction):stripLayout(items,shape);
  if(direction==='horizontal')return arrange(sizes,ratio);
  const rotated=arrange(sizes.map(s=>({width:s.height,height:s.width})),ratio.split(':').reverse().join(':'));
  return {width:rotated.height,height:rotated.width,slots:rotated.slots.map(({x,y,w,h})=>({x:y,y:x,w:h,h:w}))};
 }
 const [a,b]=ratio.split(':').map(Number);
 const {columns,rows}=grid,cover=fit==='cover';
 // Choose a common canvas resolution from the least detailed input.
 const bound=cover?Math.min:Math.max;
 const unit=Math.min(maxUnit,Math.ceil(Math.min(...sizes.map(s=>bound(s.width*columns/a,s.height*rows/b)))));
 const width=a*unit,height=b*unit;
 const slots=sizes.map(({width:sw,height:sh},i)=>{
  const col=i%columns,row=Math.floor(i/columns);
  const x=Math.round(col*width/columns),y=Math.round(row*height/rows);
  const w=Math.round((col+1)*width/columns)-x,h=Math.round((row+1)*height/rows)-y;
  if(cover){
   const scale=Math.max(w/sw,h/sh);
   const cw=Math.max(1,Math.round(w/scale)),ch=Math.max(1,Math.round(h/scale));
   return {x,y,w,h,crop:{x:Math.floor((sw-cw)/2),y:Math.floor((sh-ch)/2),w:cw,h:ch}};
  }
  const scale=Math.min(w/sw,h/sh);
  const iw=Math.max(1,Math.round(sw*scale)),ih=Math.max(1,Math.round(sh*scale));
  return {x:x+Math.floor((w-iw)/2),y:y+Math.floor((h-ih)/2),w:iw,h:ih};
 });
 return {width,height,slots};
}

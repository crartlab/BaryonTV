import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {config,validateInputs,catalog} from '../源码/catalog.mjs';
import {findFFmpeg,nativeImages} from '../源码/media.mjs';
import {stitchImages,stitchLayout} from '../源码/image-stitch.mjs';

test('拼图是本机图片节点，只能接入两至十二张图片，支持先创建后连线',()=>{
 const c=config({route:'stitch'});
 assert.equal(c.direction,'horizontal');
 assert.ok(catalog.stitch.local&&catalog.stitch.noPrompt);
 const ref=id=>({node:{id,kind:'image',file:id+'.png'},role:'image'});
 validateInputs(c,[]);
 assert.throws(()=>validateInputs(c,[ref('a')],true),/2 至 12/);
 assert.throws(()=>validateInputs(c,[ref('a'),ref('a')],true),/已存在/);
 assert.throws(()=>validateInputs(c,Array.from({length:13},(_,i)=>ref(i)),true),/2 至 12/);
 assert.throws(()=>validateInputs(c,[{node:{kind:'note',id:'n'},role:'prompt'}]),/图片/);
 assert.throws(()=>config({...c,direction:'diagonal'}),/方向/);
 validateInputs(c,[ref('a'),ref('b')],true);
 validateInputs(config({route:'kling',duration:45}),[{...ref('ab'),role:'firstFrame'}],true);
});

test('双人首帧使用 16:9 白底居中，原始像素和图片顺序不变',()=>{
 const sizes=[{width:896,height:1344},{width:896,height:1344}];
 const h=stitchLayout(sizes,'horizontal');
 assert.deepEqual(h,{width:2400,height:1350,slots:[{x:304,y:3,w:896,h:1344},{x:1200,y:3,w:896,h:1344}]});
 assert.equal(config({route:'stitch',direction:'vertical'}).direction,'horizontal');
 assert.deepEqual(stitchLayout(sizes,'vertical'),h);
 assert.throws(()=>stitchLayout(sizes,'diagonal'),/方向/);
});
test('宽幅、混合尺寸、奇数边、十二图和超宽行都完整放入精确 16:9',()=>{
 for(const sizes of [
  [[4,9],[12,9]],[[1920,1080],[851,1200],[733,980]],[[4000,4000],[4000,4000]],
  Array(12).fill([1920,1080]),Array(12).fill([1,1])
 ]){
  const {width,height,slots}=stitchLayout(sizes.map(([width,height])=>({width,height})));
  assert.equal(width*9,height*16);assert.ok(width*height<=48e6);
  let end=slots[0].x;
  slots.forEach(({x,y,w,h},i)=>{
   assert.equal(x,end);end+=w;
   assert.ok(w>=1&&h>=1&&h<=sizes[i][1]&&w<=sizes[i][0]);
   assert.ok(Math.abs(w-h*sizes[i][0]/sizes[i][1])<=0.5);
   assert.ok(Math.abs(height-2*y-h)<=1);
  });
  assert.ok(Math.abs(width-end-slots[0].x)<=1);
 }
});
const exe=await findFFmpeg();
for(const renderer of [exe,...(exe&&nativeImages?[null]:[])]){
 test((renderer?'FFmpeg':'Core Image')+' 白底不透明、横向紧贴、宽图上下补白、窄图左右补白',{skip:!exe},async()=>{
  const folder=await mkdtemp(join(tmpdir(),'stitch-test-'));
  try{
   const pixels=[[255,0,0,255],[0,0,255,128]];
   const files=['red.png','blue.png'];
   const ff=(args,input)=>execFileSync(exe,['-v','error',...args],{input});
   for(const [w,h] of [[4,9],[8,4],[8,9]]){
    for(let i=0;i<2;i++)await writeFile(join(folder,files[i]),ff(['-f','rawvideo','-pix_fmt','rgba','-s',w+'x'+h,'-i','-','-frames:v','1','-f','image2pipe','-c:v','png','-'],Buffer.from(Array(w*h).fill(pixels[i]).flat())));
    const out=await stitchImages(renderer,folder,files,'horizontal');
    assert.equal(out.mediaAspect,16/9);
    const bytes=ff(['-i',join(folder,out.file),'-f','rawvideo','-pix_fmt','rgba','-']);
    assert.equal(bytes.length,16*9*4);
    const x0=8-w,y0=Math.floor((9-h)/2);
    for(let y=0;y<9;y++)for(let x=0;x<16;x++){
      const i=(16*y+x)*4,rgba=[...bytes.subarray(i,i+4)];
      if(x<x0||x>=x0+2*w||y<y0||y>=y0+h)assert.deepEqual(rgba,[255,255,255,255]);
      else if(x<8)assert.deepEqual(rgba,pixels[0]);
      else { assert.equal(rgba[3],255);assert.equal(rgba[2],255);assert.equal(rgba[0],rgba[1]);assert.ok(rgba[0]>=126&&rgba[0]<=190); }
    }
   }
  }finally{await rm(folder,{recursive:true,force:true});}
 });
}

test('横竖版三、四、六宫格，行优先，无重叠或缺列，缺图和超量阻止运行',()=>{
 const ref=(_,i)=>({node:{id:String(i),kind:'image',file:i+'.png'},role:'image'});
 for(const ratio of ['16:9','9:16'])for(const count of [3,4,6])for(const direction of ['horizontal','vertical']){
  const cfg=config({route:'stitch',ratio,direction,layout:'grid'+count,fit:'cover'});
  const refs=Array.from({length:count},ref);
  validateInputs(cfg,refs,true);
  validateInputs(cfg,refs.slice(1));
  assert.throws(()=>validateInputs(cfg,refs.slice(1),true),/接入 1/);
  assert.throws(()=>validateInputs(cfg,[...refs,ref(null,count)],true),/断开 1/);
  const sizes=refs.map((_,i)=>({width:107+i*12,height:89+i*25}));
  const {width,height,slots}=stitchLayout(sizes,cfg);
  const columns=count===4?2:direction==='horizontal'?3:count/3;
  assert.equal(width/height,ratio==='16:9'?16/9:9/16);
  assert.equal(slots.reduce((a,v)=>a+v.w*v.h,0),width*height);
  slots.forEach(({x,y,w,h,crop},i)=>{
   assert.equal(x,i%columns?slots[i-1].x+slots[i-1].w:0);
   assert.equal(y,i>=columns?slots[i-columns].y+slots[i-columns].h:0);
   assert.ok(x+w<=width&&y+h<=height);
   assert.ok(crop.x>=0&&crop.y>=0&&crop.x+crop.w<=sizes[i].width&&crop.y+crop.h<=sizes[i].height);
  });
 }
 assert.throws(()=>config({route:'stitch',layout:'grid5'}),/布局/);
 assert.throws(()=>config({route:'stitch',ratio:'1:1'}),/画幅/);
 assert.throws(()=>config({route:'stitch',fit:'stretch'}),/填充/);
});

test('原图直拼宫格不补底、不裁切，横向按行，竖向按列，四宫格也可切换方向',()=>{
 for(const count of [3,4,6])for(const direction of ['horizontal','vertical']){
  const cfg=config({route:'stitch',ratio:'auto',layout:'grid'+count,direction,fit:'cover'});
  assert.equal(cfg.direction,direction);
  assert.equal(cfg.fit,'contain');
  const refs=Array.from({length:count},(_,i)=>({node:{id:String(i),kind:'image',file:i+'.png'},role:'image'}));
  validateInputs(cfg,refs,true);
  assert.throws(()=>validateInputs(cfg,refs.slice(1),true),/接入 1/);
  assert.throws(()=>validateInputs(cfg,[...refs,{...refs[0],node:{...refs[0].node,id:'extra'}}],true),/断开 1/);
  const span=count===4?2:3,vertical=direction==='vertical';
  const sizes=Array(count).fill({width:897,height:1345});
  const out=stitchLayout(sizes,cfg);
  assert.equal(out.width,897*(vertical?count/span:span));
  assert.equal(out.height,1345*(vertical?span:count/span));
  out.slots.forEach((slot,i)=>{
   const a=i%span,b=Math.floor(i/span);
   assert.deepEqual(slot,{x:897*(vertical?b:a),y:1345*(vertical?a:b),w:897,h:1345});
  });
 }
});

test('原图直拼的不同尺寸按行或列等比缩小，无空隙或重叠，超大图遵守像素上限',()=>{
 for(const direction of ['horizontal','vertical'])for(const sizes of [
  [[124,64],[92,102],[105,41],[55,57]],
  [[400,300],[192,220],[140,86],[120,180],[222,302],[302,192]],
  Array(6).fill([8192,6000]),Array(4).fill([12000,720])
 ]){
  const opts={ratio:'auto',layout:'grid'+sizes.length,direction};
  const {width,height,slots}=stitchLayout(sizes.map(([width,height])=>({width,height})),opts);
  assert.ok(width*height<=48e6&&width<=16384&&height<=16384);
  assert.equal(slots.reduce((a,b)=>a+b.w*b.h,0),width*height);
  slots.forEach(({x,y,w,h,crop},i)=>{
   const [sw,sh]=sizes[i];
   assert.ok(!crop&&w>=1&&h>=1&&w<=sw&&h<=sh&&x>=0&&y>=0&&x+w<=width&&y+h<=height);
   assert.ok(Math.abs(w*sh-h*sw)<=sw+sh);
   for(const t of slots.slice(0,i))assert.ok(t.x+t.w<=x||x+w<=t.x||t.y+t.h<=y||y+h<=t.y);
  });
 }
});

test('直拼不加底，按最小宽或高适配，超长图和固定画幅限制像素',()=>{
 const sizes=[{width:7,height:5},{width:14,height:16}];
 const row=stitchLayout(sizes,{ratio:'auto',direction:'horizontal'});
 assert.deepEqual(row,{width:11,height:5,slots:[{x:0,y:0,w:7,h:5},{x:7,y:0,w:4,h:5}]});
 const col=stitchLayout(sizes,{ratio:'auto',direction:'vertical'});
 assert.deepEqual(col,{width:7,height:13,slots:[{x:0,y:0,w:7,h:5},{x:0,y:5,w:7,h:8}]});
 for(const ratio of ['auto','16:9','9:16'])for(const direction of ['horizontal','vertical']){
  const {width,height}=stitchLayout(Array(12).fill({width:8192,height:6000}),{ratio,direction});
  assert.ok(width*height<=48e6&&width<=16384&&height<=16384);
  if(ratio!=='auto')assert.equal(width/height,ratio==='16:9'?16/9:9/16);
 }
});

for(const renderer of [exe,...(exe&&nativeImages?[null]:[])])test((renderer?'FFmpeg':'Core Image')+' 实图直拼保留透明与边缘，二次拼接、宫格顺序与填充正确',{skip:!exe},async()=>{
 const folder=await mkdtemp(join(tmpdir(),'stitch-grid-'));
 try{
  const ff=(args,input)=>execFileSync(exe,['-v','error',...args],{input});
  const colors=[[255,0,0,255],[0,0,255,128],[0,255,0,255],[255,255,0,255],[255,0,255,255],[0,255,255,255]];
  const files=colors.map((_,i)=>i+'.png');
  for(const [i,file] of files.entries()){
   const data=Buffer.from(Array(16*9).fill(colors[i]).flat());
   await writeFile(join(folder,file),ff(['-f','rawvideo','-pix_fmt','rgba','-s','16x9','-i','-','-frames:v','1','-f','image2pipe','-c:v','png','-'],data));
  }
  const render=async(inputs,opts)=>{
   const out=await stitchImages(renderer,folder,inputs,opts);
   const bytes=ff(['-i',join(folder,out.file),'-f','rawvideo','-pix_fmt','rgba','-']);
   const width=Math.round(Math.sqrt(bytes.length/4*out.mediaAspect)),height=bytes.length/4/width;
   return {width,height,file:out.file,at:(x,y)=>[...bytes.subarray(4*(y*width+x),4*(y*width+x+1))]};
  };
  const row=await render(files.slice(0,2),{ratio:'auto',direction:'horizontal'});
  assert.deepEqual([row.width,row.height],[32,9]);
  assert.deepEqual(row.at(15,0),colors[0]);assert.deepEqual(row.at(16,8),colors[1]);
  const col=await render([row.file,files[2]],{ratio:'auto',direction:'vertical'});
  assert.deepEqual([col.width,col.height],[16,14]);
  assert.ok(Math.abs(col.at(15,0)[3]-128)<=1);assert.deepEqual(col.at(15,5),colors[2]);
  for(const count of [3,4,6])for(const direction of ['horizontal','vertical']){
   const span=count===4?2:3,vertical=direction==='vertical';
   const {width,height,at}=await render(files.slice(0,count),{ratio:'auto',layout:'grid'+count,direction});
   assert.deepEqual([width,height],[(vertical?count/span:span)*16,(vertical?span:count/span)*9]);
   for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const c=Math.floor(x/16),r=Math.floor(y/9);
    assert.deepEqual(at(x,y),colors[vertical?c*span+r:r*span+c]);
   }
  }
  // Core Image converts through linear sRGB when resampling. Alpha must stay opaque.
  const checkColor=(actual,expected)=>{
   assert.equal(actual[3],255);
   assert.ok(actual.every((v,i)=>Math.abs(v-expected[i])<=3),actual+' vs '+expected);
  };
  for(const [ratio,count,fit,columns] of [['9:16',3,'contain',1],['16:9',4,'contain',2],['16:9',6,'cover',3],['9:16',6,'cover',2]]){
   const {width,height,at}=await render(files.slice(0,count),{ratio,layout:'grid'+count,fit});
   assert.equal(width/height,ratio==='16:9'?16/9:9/16);
   for(let i=0;i<count;i++){
    const pixel=at(Math.floor((i%columns+.5)*width/columns),Math.floor((Math.floor(i/columns)+.5)*height*columns/count));
    if(i===1){assert.equal(pixel[3],255);assert.ok(pixel[0]>100&&pixel[2]===255);}
    else checkColor(pixel,colors[i]);
   }
   if(fit==='cover'){checkColor(at(0,0),colors[0]);checkColor(at(width-1,height-1),colors[count-1]);}
  }
 }finally{await rm(folder,{recursive:true,force:true});}
});

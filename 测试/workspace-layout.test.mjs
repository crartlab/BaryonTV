import {outputPosition,mediaBounds} from '../源码/public/output-layout.js';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import test from 'node:test';
import {workspaceLayout} from '../源码/workspace-layout.mjs';
import {catalog} from '../源码/catalog.mjs';
import {scrollOptimizerSource} from '../源码/public/prompt-optimizer.js';
import {finishes,defaultFinish,finishForNode,assignFinish,finishUsage} from '../源码/public/node-finish.js';

test('提示词优化只接管原编辑框上方的滚动，侧栏、画布和缩放手势保持独立',()=>{
 const dialog={getBoundingClientRect:()=>({left:600,right:990,top:50,bottom:800})};
 const form={getBoundingClientRect:()=>({left:20,right:640,top:150,bottom:660})};
 const field={form,isConnected:true,scrollTop:0,clientHeight:240};
 function wheel(options){
  let prevented=false;
  scrollOptimizerSource({currentTarget:dialog,target:dialog,clientX:180,clientY:275,
   deltaMode:0,deltaY:80,preventDefault(){prevented=true;},...options},field);
  return prevented;
 }
 assert.equal(wheel({deltaMode:2,deltaY:1}),true);
 assert.equal(field.scrollTop,240);
 assert.equal(wheel({deltaY:-75}),true);
 assert.equal(field.scrollTop,165);
 for(const event of [{clientX:610},{clientY:60},{target:{}},{ctrlKey:true},{metaKey:true},{deltaY:0}])
  assert.equal(wheel(event),false);
 field.isConnected=false;
 assert.equal(wheel({}),false);
 assert.equal(field.scrollTop,165);
});

function fixture(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec('PRAGMA foreign_keys=ON; CREATE TABLE boards(id TEXT PRIMARY KEY, category TEXT);');
 const add=db.prepare('INSERT INTO boards VALUES(?,?)');
 for(const id of ['a','b','1','c','2','d'])add.run(id,/\d/.test(id)?'default':'custom');
 const layout=workspaceLayout(db);
 const all=()=>db.prepare('SELECT * FROM boards ORDER BY rowid').all();
 const order=(space=layout)=>space.order(all()).map(b=>(b.pinned?'*':'')+b.id).join(' ');
 const move=(id,pinned,before=undefined,category='custom')=>
   layout.change(all(),id,{category,pinned,...(before===undefined?{}:{before})});
 const change=(id,data)=>layout.change(all(),id,{category:'custom',pinned:false,...data});
 return {db,layout,order,move,add,all,change};
}

test('tabs retain their own order and pinned entries recover their ordinary slot',t=>{
 const {order,move,db,add}=fixture(t);
 assert.equal(order(),'a b 1 c 2 d');
 move('d',false,'b');
 move('2',false,'1','default');
 assert.equal(order(),'a d 2 b 1 c');
 move('c',true);
 move('d',true);
 move('d',true);
 assert.equal(order(),'*d *c 2 a 1 b');
 move('c',true,'d');
 assert.equal(order(workspaceLayout(db)),'*c *d 2 a 1 b');
 move('b',false,'a');
 move('d',false);move('c',false);
 assert.equal(order(),'b d 2 a 1 c');
 add.run('e','custom');
 assert.equal(order(),'b d 2 a 1 c e');
 move('b',true);
 db.prepare('DELETE FROM boards WHERE id=?').run('b');
 assert.equal(db.prepare("SELECT count(*) FROM board_layout WHERE board='b'").get()['count(*)'],0);
});

test('invalid cross-tab, stale pin and cross-group drops do not change anything',t=>{
 const {move,order}=fixture(t);
 move('a',true);
 for(const args of [['b',false,'a'],['b',false,'2'],['a',false,'b'],['a',true,'a'],['b',false,'stale'],['1',true],['b','yes']]){
  assert.throws(()=>move(...args),{status:409});
 }
 assert.equal(order(),'*a b 1 c 2 d');
});

test('子画布保持两层，主画布排序时子画布跟随，组内各自置顶和排序',t=>{
 const {db,layout,all,move,change}=fixture(t);
 const view=(space=layout)=>space.order(all()).filter(b=>b.category==='custom')
  .map(b=>(b.parentId||'')+(b.pinned?'*':'')+b.id).join(' ');
 change('c',{moveTo:'b'});change('d',{moveTo:'b'});
 assert.equal(view(),'a b bc bd');
 change('d',{parentId:'b',before:'c'});
 assert.equal(view(),'a b bd bc');
 change('c',{parentId:'b',pinned:true});
 move('b',true);
 assert.equal(view(workspaceLayout(db)),'*b b*c bd a');
 change('d',{parentId:'b',moveTo:'a'});
 assert.equal(view(),'*b b*c a ad');
 change('d',{parentId:'a',moveTo:null});
 assert.equal(view(),'*b b*c a d');
 assert.equal(layout.order(all()).filter(b=>b.category==='default').length,2);
});

test('拒绝跨目录、循环、第三层和过期的移动请求，不能打散现有分组',t=>{
 const {change,order,db}=fixture(t);
 change('b',{moveTo:'a'});
 for(const [id,data] of [
  ['a',{moveTo:'a'}],['a',{moveTo:'b'}],['a',{moveTo:'c'}],['c',{moveTo:'b'}],
  ['b',{moveTo:null}],['b',{parentId:'a',before:'c'}],['c',{before:'b'}],
  ['d',{moveTo:'1'}],['d',{moveTo:'missing'}],['d',{moveTo:'a',before:'a'}]
 ])assert.throws(()=>change(id,data),{status:409});
 assert.equal(order(),'a b 1 c 2 d');
 assert.deepEqual(db.prepare('SELECT * FROM board_parents').all().map(r=>[r.board,r.parent]),[['b','a']]);
});

test('删除主画布只移除分组关系，子画布回到顶层并保留置顶',t=>{
 const {db,change,order,all,layout}=fixture(t);
 change('c',{moveTo:'a'});change('d',{moveTo:'a'});
 change('c',{parentId:'a',pinned:true});
 db.prepare('DELETE FROM boards WHERE id=?').run('a');
 assert.equal(order(),'*c 1 b 2 d');
 assert.ok(layout.order(all()).every(b=>b.parentId===null));
});

test('主画布和子画布标记分别保存，重开、移出、清除都不改动原有内容',t=>{
 const {layout,all,db,change}=fixture(t);
 const child={icon:'clap',color:'gold'},parent={icon:'folder',color:'ice'};
 const saved=id=>workspaceLayout(db).order(all()).find(b=>b.id===id).marker;
 const before=all();
 change('d',{moveTo:'a'});
 layout.setMarker('a',parent);layout.setMarker('d',child);
 assert.deepEqual(saved('a'),parent);assert.deepEqual(saved('d'),child);
 for(const marker of [{icon:'fake',color:'ice'},{icon:'star',color:'red'},{icon:'__proto__',color:'ice'},undefined])
  assert.throws(()=>layout.setMarker('d',marker),{status:400});
 change('d',{parentId:'a',moveTo:null});
 layout.setMarker('a',null);
 assert.equal(saved('a'),null);assert.deepEqual(saved('d'),child);
 assert.deepEqual(all(),before);
 db.prepare('DELETE FROM boards WHERE id=?').run('d');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM board_markers').get().n,0);
});

test('all finishes persist across workspace initialization without moving boards',t=>{
 const {layout,db,order}=fixture(t);
 assert.deepEqual(finishes.map(([id])=>id),['ice','tide','mist','strata','halo','flow']);
 assert.equal(layout.finish(),'auto');
 for(const [finish] of [...finishes,defaultFinish]){
  layout.setFinish(finish);
  assert.equal(workspaceLayout(db).finish(),finish);
 }
 assert.equal(order(),'a b 1 c 2 d');
});

test('retired or unrecognized preferences resolve to the same default as a new install',t=>{
 const {db,layout,order}=fixture(t);
 for(const key of ['pulse','iris','classic','ripple','pane','missing']){
  db.prepare('INSERT OR REPLACE INTO workspace_appearance VALUES(1,?)').run(key);
  assert.equal(workspaceLayout(db).finish(),'auto');
 }
 layout.setFinish('strata');
 assert.equal(workspaceLayout(db).finish(),'strata');
 assert.equal(order(),'a b 1 c 2 d');
});

test('按类型应用外观，拼图优先于图像类型，切换接口后更新',()=>{
 const node={kind:'generator',config:{}};
 for(const [route,def] of Object.entries(catalog)){
  node.config.route=route;
  const expected=route==='stitch'?'flow':({note:'mist',image:'tide',video:'halo',audio:'strata'}[def.kind]??'flow');
  assert.equal(finishForNode(node,catalog),expected,route);
 }
 for(const [kind,id] of Object.entries({desk:'flow',note:'mist',audio:'strata',image:'tide',video:'halo'}))
  assert.equal(finishForNode({kind},catalog),id);
 assert.equal(finishForNode({kind:'image',config:{route:'stitch'}},catalog),'flow');
});
test('文本节点、文本输出和文本模型用纯雾玻璃，切换类型时清除和恢复纹理',()=>{
 const props=new Map();
 const card={dataset:{},style:{setProperty:(k,v)=>props.set(k,v)}};
 const check=(node,id,art)=>{
  assignFinish(card,node,catalog);
  assert.equal(card.dataset.typeFinish,id);
  assert.equal(props.get('--type-art'),art);
 };
 assert.equal(finishUsage.mist,'文本');
 check({kind:'note'},'mist','none');
 check({kind:'generator',config:{route:'kling'}},'halo','url("/halo.webp")');
 check({kind:'generator',config:{route:'eva-responses'}},'mist','none');
 check({kind:'generator',config:{route:'stitch'}},'flow','url("/flow.webp")');
 check({kind:'note',config:{route:'responses'}},'mist','none');
});
test('registered textures are distinct, bundled and readable by both clients',()=>{
 const src=new URL('../源码/',import.meta.url);
 const manifest=JSON.parse(readFileSync(new URL('release-files.json',src),'utf8'));
 assert.equal(new Set(finishes.map(([id])=>id)).size,finishes.length);
 for(const [id,,file] of finishes){
  if(id==='mist')continue;
  assert.ok(manifest.public.includes(file),file);
  assert.equal(readFileSync(new URL('public/'+file,src)).toString('ascii',8,12),'WEBP',file);
 }
});

const generator={id:'source',kind:'generator',x:100,y:400};
const output=(x,y,ratio='16:9',kind='image')=>({id:x+'-'+y,kind,x,y,config:{ratio},status:'running'});

test('横图和视频紧邻本行，忽略下一行的四张横图，不追随移到远处的旧输出',()=>{
 const row=Array.from({length:4},(_,i)=>output(486+369*i,658));
 const moved={...output(2610,400),outputNumber:4,parent:generator.id};
 const other={...output(504,1136),outputNumber:5,parent:generator.id};
 for(const kind of ['video','image']){
  for(const ratio of ['16:9','auto','adaptive']){
   assert.deepEqual(outputPosition(generator,{kind,config:{ratio}},[generator,moved,...row,other]),{x:504,y:400});
  }
 }
});

test('紧凑排布下，上排竖图不挤走本行横图，避免压到标题或下排',()=>{
 const above=output(504,99,'2:3');
 const below=output(504,662);
 const p=outputPosition(generator,output(0,0),[generator,above,below]);
 assert.equal(p.x,504);
 assert.ok(p.y>=above.y+mediaBounds(above).height);
 assert.ok(p.y+mediaBounds(below).height<=below.y);
 const staggered=Array.from({length:4},(_,i)=>({id:'note'+i,kind:'note',x:486+369*i,y:658}));
 assert.deepEqual(outputPosition(generator,output(0,0),[generator,...staggered,output(504,400)]),{x:908,y:400});
 const portrait=output(0,0,'3:4');
 assert.deepEqual(outputPosition(generator,portrait,[generator,output(504,66),output(504,736)]),{x:504,y:400});
});

test('右侧已占用时连续向右，删除后补空位，多图回传按前一张的实际宽度排列',()=>{
 const previous={...output(504,400),parent:generator.id,outputNumber:1,status:'ready',file:'one',mediaAspect:3/4};
 const after={...output(793,400),parent:generator.id,outputNumber:2};
 const next=output(0,0,'3:4');
 assert.deepEqual(outputPosition(generator,next,[generator,previous,after]),{x:1197,y:400});
 assert.deepEqual(outputPosition(generator,next,[generator,after]),{x:504,y:400});
 assert.deepEqual(outputPosition(generator,next,[generator,previous]),{x:793,y:400});
 const dragged={...previous,x:870,y:20};
 assert.deepEqual(outputPosition(generator,next,[generator,dragged],undefined,dragged),{x:1159,y:20});
 assert.deepEqual(outputPosition(generator,next,[generator,{...previous,mediaAspect:undefined}],{file:'one',aspect:2/3}),{x:768,y:400});
});

test('宽屏、竖屏、自动画幅和实测成片尺寸使用同一套几何规则',()=>{
 assert.equal(mediaBounds(output(0,0,'16:9')).width,340);
 assert.equal(mediaBounds(output(0,0,'9:16','video')).width,420*9/16);
 assert.equal(mediaBounds(output(0,0,'auto')).aspect,16/9);
 assert.equal(mediaBounds({...output(0,0,'16:9'),mediaAspect:2/3}).width,200);
 assert.deepEqual(outputPosition(generator,output(0,0),[generator,{id:'desk',kind:'desk',x:504,y:228,width:1000,height:520}]),{x:1568,y:400});
});

test('添加节点入口分为四类，快捷工具与素材各自保留单层入口',()=>{
 const html=readFileSync(new URL('../源码/public/index.html',import.meta.url),'utf8').split('<section id="createMenu"')[1].split('</section>')[0];
 const routes=s=>Array.from(s.matchAll(/data-create="([^"]+)"/g),m=>m[1]);
 const panels=html.split('<div id="create');
 const root=panels.shift();
 assert.deepEqual(routes(root),['note','stitch','desk','upload','openAudio','paste']);
 assert.deepEqual(panels.map(routes),[['banana','eva-banana','midjourney','banana-upscale'],['eva-happywan','grs-happywan','muse','kling','eva-magi','wan-auto','h3-auto'],['eva-indextts2','eva-seed-audio','suno-separate'],['suno','suno-extend','eva-music']]);
 for(const panel of panels)assert.ok(root.includes('aria-controls="create'+panel.split('"')[0]+'"'));
});

test('空画布只有三个生成入口，顶栏最右是设置，不再依赖生成菜单',()=>{
 const html=readFileSync(new URL('../源码/public/index.html',import.meta.url),'utf8');
 const header=html.match(/<header>([\s\S]*?)<\/header>/)[1];
 assert.doesNotMatch(header,/id="gen(Menu)?"/);
 assert.match(header,/<button id="workspaceSettings"[^>]*><span data-icon="settings"><\/span><\/button>\s*$/);
 const empty=html.match(/<section id="empty"[\s\S]*?<\/section>/)[0];
 assert.deepEqual(Array.from(empty.matchAll(/data-quick="([^"]+)"/g),m=>m[1]),['banana','eva-happywan','suno']);
});

test('欢迎页简介与离线正文一致，保留非营利声明、口号和许可',()=>{
 const html=readFileSync(new URL('../源码/public/index.html',import.meta.url),'utf8');
 const info=JSON.parse(readFileSync(new URL('../源码/public/announcement.json',import.meta.url),'utf8'));
 for(const key of ['aboutTitle','message','mission','nonprofit','apiPolicy','slogan','license']){
  assert.ok(info[key]&&html.includes('data-copy="'+key+'">'+info[key]));
 }
 assert.match(info.nonprofit,/非商业使用完全免费/);
 assert.match(info.apiPolicy,/不做商业推广，不从中获取收益/);
 assert.equal(info.slogan,'无限创意，自在创作。');
 assert.match(info.license,/禁止商用.*郑州火种文化创意有限公司/);
 assert.doesNotMatch(html,/data-copy="recommendation"/);
});

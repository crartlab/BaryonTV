import {python} from './workspace-folders.mjs';
import {workspaceLayout} from './workspace-layout.mjs';
import {execFile} from 'node:child_process';
import {readFile, readdir, realpath, stat, lstat, access, mkdir, rename, rm, writeFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';

const run=promisify(execFile);

export async function projectArchive(db, dataDir, appDir){
  let config;
  try {config=await readFile(path.join(dataDir,'project-archive.json'),'utf8');}
  catch(error){if(error.code!=='ENOENT')throw error;}
  const workspace=config?JSON.parse(config).workspace:null;
  if(config&&!path.isAbsolute(workspace))throw Error('工作区路径须为绝对路径');

  // Keep finished files attributable even if a card is deleted while the volume is offline.
  db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS archive_projects(board TEXT PRIMARY KEY REFERENCES boards(id),project TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS board_categories(board TEXT PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,category TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS archive_media(board TEXT NOT NULL,node TEXT NOT NULL,file TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(board,node,file));
    DROP TRIGGER IF EXISTS archive_media_insert;
    CREATE TRIGGER archive_media_insert AFTER INSERT ON nodes
    WHEN json_extract(NEW.body,'$.file') IS NOT NULL BEGIN
      INSERT INTO archive_media VALUES(NEW.board,NEW.id,json_extract(NEW.body,'$.file'),NEW.body)
      ON CONFLICT(board,node,file) DO UPDATE SET body=excluded.body;
    END;
    DROP TRIGGER IF EXISTS archive_media_update;
    CREATE TRIGGER archive_media_update AFTER UPDATE OF body ON nodes
    WHEN json_extract(NEW.body,'$.file') IS NOT NULL AND
      (json_extract(NEW.body,'$.file') IS NOT json_extract(OLD.body,'$.file') OR
       json_extract(NEW.body,'$.title') IS NOT json_extract(OLD.body,'$.title'))
    BEGIN INSERT INTO archive_media VALUES(NEW.board,NEW.id,json_extract(NEW.body,'$.file'),NEW.body)
      ON CONFLICT(board,node,file) DO UPDATE SET body=excluded.body; END;
    INSERT OR IGNORE INTO archive_media SELECT board,id,json_extract(body,'$.file'),body FROM nodes WHERE json_extract(body,'$.file') IS NOT NULL;
    COMMIT;`);

  const layout=workspaceLayout(db);
  const rev=db.prepare('SELECT total_changes() AS writes, data_version AS external FROM pragma_data_version');
  const bindings=db.prepare('SELECT board,project FROM archive_projects');
  const categories=db.prepare('SELECT board,category FROM board_categories');
  const allBoards=db.prepare('SELECT id,title FROM boards ORDER BY rowid');
  const legacyDefaultDocs=path.join(os.homedir(),'Documents');
  const registryFile=workspace&&path.join(workspace,'00_工作区总控','画布归属.json');
  function isInside(childPath, parentPath){
    if(!childPath||!parentPath)return false;
    const c=path.resolve(childPath), p=path.resolve(parentPath);
    return c===p||c.startsWith(p+path.sep);
  }
  function classify(folder, defaultRoot, explicit){
    if(explicit==='default'||explicit==='custom')return explicit;
    if(!folder)return 'default';
    if(isInside(folder, defaultRoot))return 'default';
    if(path.resolve(folder)===legacyDefaultDocs)return 'default';
    return 'custom';
  }
  function categoryForProject(project){
    if(!project)return null;
    const row=db.prepare(`SELECT c.category FROM board_categories c
      JOIN archive_projects p ON p.board=c.board WHERE p.project=? LIMIT 1`).get(project);
    return row?.category||null;
  }
  async function readRegistry(){
    if(!workspace)return {legacy:[],registry:{}};
    try{
      const registry=JSON.parse(await readFile(registryFile,'utf8'));
      const legacy=(await readdir(workspace,{withFileTypes:true})).filter(e=>e.isDirectory()&&/^\d{8}_\d{2,}.+/.test(e.name)).map(e=>e.name).sort();
      return {legacy,registry};
    }catch(error){
      if(!['ENOENT','ENOTDIR','EACCES'].includes(error.code))throw error;
      return {legacy:[],registry:{}};
    }
  }
  function resolveFolder(boardId, bindingMap, registry){
    const stored=bindingMap.get(boardId)||registry[boardId]?.['项目目录'];
    return stored?(path.isAbsolute(stored)?stored:workspace&&path.join(workspace,stored)):null;
  }
  async function manifestBoardId(dir){
    try{return JSON.parse(await readFile(path.join(dir,'画布.json'),'utf8')).id||null;}
    catch{return null;}
  }
  async function findInDefaultRoot(boardId, defaultRoot){
    if(!boardId||!defaultRoot)return null;
    const entries=await readdir(defaultRoot,{withFileTypes:true}).catch(()=>[]);
    for(const entry of entries){
      if(!entry.isDirectory()||entry.name.startsWith('.'))continue;
      const projectDir=path.join(defaultRoot,entry.name);
      if(await manifestBoardId(projectDir)===boardId)return projectDir;
      const subEntries=await readdir(projectDir,{withFileTypes:true}).catch(()=>[]);
      for(const sub of subEntries){
        if(!sub.isDirectory()||sub.name.startsWith('.'))continue;
        const subDir=path.join(projectDir,sub.name);
        if(await manifestBoardId(subDir)===boardId)return projectDir;
        if(sub.name==='08_重子工作台'){
          const legacyEntries=await readdir(subDir,{withFileTypes:true}).catch(()=>[]);
          for(const leg of legacyEntries){
            if(!leg.isDirectory()||leg.name.startsWith('.'))continue;
            if(await manifestBoardId(path.join(subDir,leg.name))===boardId)return projectDir;
          }
        }
      }
    }
    return null;
  }
  async function relocateIfMoved(boardId, folder, defaultRoot){
    if(!boardId||!defaultRoot)return folder;
    if(folder&&(await stat(folder).catch(()=>null))?.isDirectory())return folder;
    const found=await findInDefaultRoot(boardId,defaultRoot);
    if(!found)return folder;
    const resolved=await realpath(found).catch(()=>found);
    db.prepare('INSERT INTO archive_projects VALUES(?,?) ON CONFLICT(board) DO UPDATE SET project=excluded.project').run(boardId,resolved);
    db.prepare("INSERT INTO board_categories VALUES(?,'default') ON CONFLICT(board) DO UPDATE SET category='default'").run(boardId);
    return resolved;
  }
  async function decorateBoards(boardRows, defaultRoot, preloaded){
    const {registry}=preloaded||await readRegistry();
    const bindingMap=new Map(bindings.all().map(r=>[r.board,r.project]));
    const categoryMap=new Map(categories.all().map(r=>[r.board,r.category]));
    const results=[];
    for(const b of boardRows){
      let folder=resolveFolder(b.id,bindingMap,registry);
      let explicit=categoryMap.get(b.id);
      if(defaultRoot&&folder&&path.isAbsolute(folder)){
        const moved=await relocateIfMoved(b.id,folder,defaultRoot);
        if(moved&&moved!==folder){folder=moved;explicit='default';}
      }
      const category=classify(folder,defaultRoot,explicit);
      results.push({...b,folder,category});
    }
    return layout.order(results);
  }
  async function runSync(board){
    const args=[path.join(appDir,'project_archive.py'),'sync'];
    if(board)args.push('--board',board);
    await run(python,args,{env:{...process.env,ZTV_DATA:dataDir}});
  }
  let last='',busy=false,lastError='';
  async function sync(){
    if(busy)return;
    const version=JSON.stringify(rev.get());
    if(last===version)return;
    busy=true;
    try{
      if(workspace||bindings.all().length)await runSync();
      last=version;
      lastError='';
    }catch(error){
      const message=(error.stderr||error.message).trim();
      if(message!==lastError)console.error('项目归档等待重试',message);
      lastError=message;
    }finally{busy=false;}
  }
  setInterval(sync,15000).unref();
  setTimeout(sync,1000).unref();
  async function ensureDirectory(folder){
    const trimmed=process.platform==='win32'?folder.replaceAll('/','\\').replace(/\\+$/,''):folder.replace(/\/+$/,'')||'/';
    const normalized=path.normalize(trimmed);
    const parts=trimmed.split(path.sep);
    if(!path.isAbsolute(normalized)||normalized!==trimmed||parts.includes('..')||parts.includes('.'))throw Error('项目文件夹路径无效');
    const name=path.basename(normalized);
    if(!name||name.startsWith('.'))throw Error('项目文件夹名称无效');
    const parent=path.dirname(normalized);
    const existingParent=await stat(parent).then(s=>s.isDirectory(),()=>false);
    if(existingParent){
      await access(parent,constants.W_OK|constants.X_OK);
      await mkdir(normalized,{recursive:true});
      return;
    }
    const grand=path.dirname(parent);
    if(grand===legacyDefaultDocs&&parent===path.join(legacyDefaultDocs,'重子工作台')){
      await mkdir(normalized,{recursive:true});
      return;
    }
    const existingGrand=await stat(grand).then(s=>s.isDirectory(),()=>false);
    if(!existingGrand||grand==='/'||grand==='/Volumes')throw Error('上级目录不存在，请确认磁盘已连接');
    await access(grand,constants.W_OK|constants.X_OK);
    await mkdir(normalized,{recursive:true});
  }
  async function directory(folder,{create=false}={}){
    if(typeof folder!=='string'||!path.isAbsolute(folder)||folder.includes('\0'))throw Error('请选择项目文件夹');
    if(process.platform==='win32'){
      if(!/^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/.test(folder))throw Error('请输入带盘符的完整目录路径');
      folder=folder.replaceAll('/','\\');
      if(/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(path.basename(folder)))throw Error('该名称由 Windows 保留，请更换项目名称');
    }
    const existing=await lstat(folder).catch(error=>{
      if(error.code!=='ENOENT')throw error;
      return null;
    });
    if(!existing){
      if(!create)throw Error('所选项目文件夹不存在');
      await ensureDirectory(folder);
    }
    const resolved=await realpath(folder);
    if(!(await stat(resolved)).isDirectory())throw Error('请选择一个文件夹');
    await access(resolved,constants.W_OK|constants.X_OK);
    const archive=await lstat(path.join(resolved,'08_重子工作台')).catch(error=>{
      if(error.code!=='ENOENT')throw error;
    });
    if(archive&&!archive.isDirectory())throw Error('项目内的 08_重子工作台 须为普通文件夹');
    if(archive)await access(path.join(resolved,'08_重子工作台'),constants.W_OK|constants.X_OK);
    return resolved;
  }
  async function info(board, defaultRoot=''){
    const preloaded=await readRegistry();
    const {legacy,registry}=preloaded;
    const boards=await decorateBoards(allBoards.all(),defaultRoot,preloaded);
    const rows=bindings.all();
    const external=[...new Set(rows.map(r=>r.project).filter(p=>path.isAbsolute(p)))].sort();
    const active=boards.find(b=>b.id===board);
    const folder=active?.folder||null;
    return {enabled:Boolean(workspace||external.length),projects:[...legacy,...external],folder,
      category:active?.category||classify(folder,defaultRoot),defaultRoot,boards,
      available:Boolean(folder&&(await stat(folder).catch(()=>null))?.isDirectory())};
  }
  async function binding(folder,options){
    const resolved=await directory(folder,options);
    if(workspace&&path.dirname(resolved)===workspace&&(await info()).projects.includes(path.basename(resolved)))return path.basename(resolved);
    return resolved;
  }
  function safeName(value){
    return String(value||'').normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').trim().replace(/\s+/g,' ').replace(/^[. ]+|[. ]+$/g,'').slice(0,60).replace(/[. ]+$/g,'')||'未命名';
  }
  async function renameBoardFolder(boardId, newTitle, defaultRoot){
    const preloaded=await readRegistry();
    const bindingRows=bindings.all();
    const bindingMap=new Map(bindingRows.map(r=>[r.board,r.project]));
    const categoryMap=new Map(categories.all().map(r=>[r.board,r.category]));
    let folder=resolveFolder(boardId,bindingMap,preloaded.registry);
    let explicit=categoryMap.get(boardId);
    if(defaultRoot&&folder&&path.isAbsolute(folder)){
      const moved=await relocateIfMoved(boardId,folder,defaultRoot);
      if(moved&&moved!==folder){folder=moved;explicit='default';}
    }
    const category=classify(folder,defaultRoot,explicit);
    if(category!=='default'||!folder||!path.isAbsolute(folder))return null;
    const resolvedRoot=defaultRoot?await realpath(defaultRoot).catch(()=>path.resolve(defaultRoot)):'';
    const resolvedFolder=await realpath(folder).catch(()=>path.resolve(folder));
    const clean=safeName(newTitle);
    const sharedCount=bindingRows.filter(r=>r.project&&path.isAbsolute(r.project)&&path.resolve(r.project)===path.resolve(folder)).length;
    let fromPath=null, toPath=null, updateBinding=false;
    if(resolvedRoot&&path.dirname(resolvedFolder)===resolvedRoot&&sharedCount<=1){
      fromPath=resolvedFolder;
      toPath=path.join(resolvedRoot,clean);
      updateBinding=true;
    }else if((await stat(resolvedFolder).catch(()=>null))?.isDirectory()){
      const entries=await readdir(resolvedFolder,{withFileTypes:true}).catch(()=>[]);
      for(const entry of entries){
        if(!entry.isDirectory()||entry.name.startsWith('.'))continue;
        const candidate=path.join(resolvedFolder,entry.name);
        if(await manifestBoardId(candidate)===boardId){
          fromPath=candidate;
          toPath=path.join(resolvedFolder,clean);
          updateBinding=false;
          break;
        }
      }
    }
    if(!fromPath||!toPath||fromPath===toPath)return null;
    const fromStat=await lstat(fromPath).catch(err=>{if(err.code==='ENOENT')return null;throw err;});
    if(fromStat){
      if(!fromStat.isDirectory())throw Error('原项目路径不是文件夹，无法重命名');
      const targetStat=await lstat(toPath).catch(err=>{if(err.code==='ENOENT')return null;throw err;});
      const sameInode=Boolean(targetStat&&targetStat.dev===fromStat.dev&&targetStat.ino===fromStat.ino);
      if(targetStat&&!sameInode)throw Object.assign(Error('目标文件夹「'+clean+'」已存在，请换一个名称'),{status:409});
      if(sameInode){
        const tempPath=path.join(path.dirname(fromPath),'.rename-'+Date.now()+'-'+Math.random().toString(36).slice(2,8));
        await rename(fromPath,tempPath);
        try{await rename(tempPath,toPath);}catch(err){await rename(tempPath,fromPath).catch(()=>{});throw err;}
      }else{
        await rename(fromPath,toPath);
      }
    }
    const finalPath=await realpath(toPath).catch(()=>toPath);
    return {from:fromPath,to:finalPath,updateBinding};
  }
  const workbenchItems=new Set(['画布.json','01_导入素材','02_生成图片','03_生成片段','04_生成音频','05_剪辑导出','.DS_Store']);
  async function isProtectedDir(target, defaultRoot){
    const resolved=await realpath(target).catch(()=>path.resolve(target));
    const home=await realpath(os.homedir()).catch(()=>path.resolve(os.homedir()));
    const set=new Set(['/','/Users','/Volumes',home,path.join(home,'Documents'),path.join(home,'Desktop'),path.join(home,'Downloads')]);
    if(defaultRoot)set.add(await realpath(defaultRoot).catch(()=>path.resolve(defaultRoot)));
    if(workspace)set.add(await realpath(workspace).catch(()=>path.resolve(workspace)));
    if(resolved===path.parse(resolved).root||set.has(resolved))return true;
    if(path.dirname(resolved)==='/Volumes')return true;
    return false;
  }
  async function deletePlan(boardId, defaultRoot){
    const preloaded=await readRegistry();
    const bindingRows=bindings.all();
    const bindingMap=new Map(bindingRows.map(r=>[r.board,r.project]));
    const categoryMap=new Map(categories.all().map(r=>[r.board,r.category]));
    let folder=resolveFolder(boardId,bindingMap,preloaded.registry);
    let explicit=categoryMap.get(boardId);
    if(defaultRoot&&folder&&path.isAbsolute(folder)){
      const moved=await relocateIfMoved(boardId,folder,defaultRoot);
      if(moved&&moved!==folder){folder=moved;explicit='default';}
    }
    const category=classify(folder,defaultRoot,explicit);
    const regEntry=preloaded.registry[boardId];
    if(category!=='default'){
      return {category,folder,paths:[],exists:false,preserveLocal:true,removeRegistry:Boolean(regEntry&&workspace)};
    }
    if(!folder||!path.isAbsolute(folder))return {category,folder:null,paths:[],exists:false,preserveLocal:false,removeRegistry:false};
    const resolvedRoot=defaultRoot?await realpath(defaultRoot).catch(()=>path.resolve(defaultRoot)):'';
    const resolvedFolder=await realpath(folder).catch(()=>path.resolve(folder));
    const sharedCount=bindingRows.filter(r=>r.project&&path.isAbsolute(r.project)&&path.resolve(r.project)===path.resolve(folder)).length;
    const folderStat=await stat(resolvedFolder).catch(()=>null);
    if(!folderStat?.isDirectory()){
      return {category,folder:resolvedFolder,paths:[],exists:false,removeRegistry:false};
    }
    const protectedFolder=await isProtectedDir(resolvedFolder,defaultRoot);
    // Dedicated folder directly under defaultRoot -> delete the whole project folder
    if(!protectedFolder&&sharedCount<=1&&resolvedRoot&&path.dirname(resolvedFolder)===resolvedRoot){
      return {category,folder:resolvedFolder,paths:[resolvedFolder],exists:true,removeRegistry:false};
    }
    // Board archived directly at folder root
    if(!protectedFolder&&sharedCount<=1&&await manifestBoardId(resolvedFolder)===boardId){
      const entries=await readdir(resolvedFolder).catch(()=>[]);
      const onlyWorkbench=entries.every(name=>workbenchItems.has(name));
      if(onlyWorkbench)return {category,folder:resolvedFolder,paths:[resolvedFolder],exists:true,removeRegistry:false};
      const items=entries.filter(name=>name!=='.DS_Store'&&workbenchItems.has(name)).map(name=>path.join(resolvedFolder,name));
      return {category,folder:resolvedFolder,paths:items,exists:items.length>0,removeRegistry:false};
    }
    // Look for dedicated child board directory (direct or inside legacy 08_重子工作台)
    const entries=await readdir(resolvedFolder,{withFileTypes:true}).catch(()=>[]);
    for(const entry of entries){
      if(!entry.isDirectory()||entry.name.startsWith('.'))continue;
      const childDir=path.join(resolvedFolder,entry.name);
      if(await manifestBoardId(childDir)===boardId){
        if(!await isProtectedDir(childDir,defaultRoot)){
          return {category,folder:resolvedFolder,paths:[childDir],exists:true,removeRegistry:false};
        }
      }
      if(entry.name==='08_重子工作台'){
        const legacyEntries=await readdir(childDir,{withFileTypes:true}).catch(()=>[]);
        for(const leg of legacyEntries){
          if(!leg.isDirectory()||leg.name.startsWith('.'))continue;
          const legDir=path.join(childDir,leg.name);
          if(await manifestBoardId(legDir)===boardId&&!await isProtectedDir(legDir,defaultRoot)){
            return {category,folder:resolvedFolder,paths:[legDir],exists:true,removeRegistry:false};
          }
        }
      }
    }
    return {category,folder:resolvedFolder,paths:[],exists:false,removeRegistry:false};
  }
  async function deleteBoardFiles(boardId, defaultRoot){
    const plan=await deletePlan(boardId,defaultRoot);
    const removed=[];
    if(plan.category==='default'){
      for(const target of plan.paths){
        if(await isProtectedDir(target,defaultRoot))throw Error('拒绝删除受保护的系统或根目录');
        await rm(target,{recursive:true,force:true});
        removed.push(target);
      }
    }
    if(plan.removeRegistry&&registryFile){
      try{
        const reg=JSON.parse(await readFile(registryFile,'utf8'));
        if(Object.hasOwn(reg,boardId)){
          delete reg[boardId];
          await writeFile(registryFile,JSON.stringify(reg,null,2)+'\n','utf8');
        }
      }catch(error){
        if(!['ENOENT','EACCES'].includes(error.code))throw error;
      }
    }
    return {removed,plan};
  }
  return {layout,info,binding,runSync,decorateBoards,classify,categoryForProject,renameBoardFolder,deletePlan,deleteBoardFiles};
}

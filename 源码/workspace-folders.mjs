import {access, cp, copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile), domain='studio.zhongzi.canvas';
const exists=p=>stat(p).then(()=>true,()=>false);
const windows=process.platform==='win32';
export const python=windows?(process.env.ZTV_PYTHON||'python'):'python3';
const documents=(windows&&process.env.ZTV_DOCUMENTS)||path.join(os.homedir(),'Documents');
const fallbackDefaultRoot=()=>path.join(documents,'重子工作台');
const winPrefs=path.join(process.env.ZTV_DATA||path.join(os.homedir(),'Library/Application Support/重子TV'),'default-project-folder.txt');
async function winDefault(){
  const folder=await readFile(winPrefs,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;return '';});
  return path.win32.isAbsolute(folder)?folder:'';
}
export const projectFolders=windows||process.platform==='darwin';
export async function revealPath(target,select=false){
  if(process.platform==='darwin'){
    await run('/usr/bin/open',select?['-R',target]:[target]);
    return;
  }
  if(!windows)throw Error('系统不支持打开本机目录');
  const explorer=path.join(process.env.SystemRoot||'C:\\Windows','explorer.exe');
  await new Promise((resolve,reject)=>{
    const child=spawn(explorer,select?['/select,',target]:[target],{stdio:'ignore'});
    child.once('error',reject);
    child.once('spawn',()=>{child.unref();resolve();});
  });
}

// Pass folder names as data, never as PowerShell syntax.
async function windowsPicker(initial){
  const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const script=`
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.Application]::EnableVisualStyles()
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $owner = New-Object System.Windows.Forms.Form
    try {
      $dialog.SelectedPath = $env:ZTV_INITIAL_FOLDER
      $dialog.ShowNewFolderButton = $true
      $owner.TopMost = $true
      $owner.ShowInTaskbar = $false
      $owner.Opacity = 0
      $owner.Show()
      if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
        [Console]::Write($dialog.SelectedPath)
      }
    } finally { $owner.Dispose(); $dialog.Dispose() }`;
  const {stdout}=await run(exe,['-NoProfile','-NonInteractive','-STA','-Command',script],
    {windowsHide:true,env:{...process.env,ZTV_INITIAL_FOLDER:initial}}).catch(()=>{throw Error('Windows 系统文件夹选择器不可用。');});
  return stdout||null;
}

let cachedDefaultRoot='', cachedDefaultAt=0;
async function preference(key){
  try{return (await run('/usr/bin/defaults',['read',domain,key])).stdout.trim();}catch{return '';}
}
export async function getDefaultRoot(fresh=false){
  if(!fresh&&cachedDefaultRoot&&Date.now()-cachedDefaultAt<5000)return cachedDefaultRoot;
  cachedDefaultRoot=(windows?await winDefault():process.platform==='darwin'&&await preference('defaultProjectDirectory'))||fallbackDefaultRoot();
  cachedDefaultAt=Date.now();
  return cachedDefaultRoot;
}
async function locateApp(root){
  const embedded=path.resolve(root,'../../..');
  const candidates=[...(embedded.endsWith('.app')?[embedded]:[]),
    path.join(os.homedir(),'Applications','重子工作台.app'),'/Applications/重子工作台.app',await preference('installedWorkbenchPath')];
  for(const candidate of candidates)if(candidate && await exists(path.join(candidate,'Contents/MacOS/Studio')))return candidate;
}
let pickerOpen=false;
export async function workspaceFolder(action,root){
  if(!['settings','chooseProject','setDefault','install'].includes(action))throw Error('未知目录操作');
  if(windows&&action==='install')throw Error('请将网页版解压到安装目录');
  if(process.platform!=='darwin'&&!windows&&action!=='settings')throw Error('系统不支持本机文件夹选择器。');
  const app=process.platform==='darwin'?await locateApp(root):null;
  async function settings(){
    const defaultRoot=await getDefaultRoot(true);
    if(process.platform!=='darwin')return {defaultRoot};
    return {install:app?path.dirname(app):root,installedCopy:await preference(app?'installedWorkbenchPath':'installedWebWorkbenchPath'),defaultRoot};
  }
  const current=await settings();
  if(action==='settings')return current;
  if(pickerOpen)throw Error('请先完成已打开的文件夹选择');
  pickerOpen=true;
  try{
    const initial=action==='install'?current.install:(await exists(current.defaultRoot)?current.defaultRoot:documents);
    const choice=windows?await windowsPicker(initial):JSON.parse((await run('/usr/bin/osascript',
      ['-l','JavaScript',path.join(root,'folder-picker.js'),action,initial])).stdout);
    if(!choice)return null;
    const dir=await realpath(choice);await access(dir,constants.W_OK);
    if(action==='chooseProject')return dir;
    if(windows){
      const temp=winPrefs+'.tmp';
      await writeFile(temp,dir,'utf8');
      await rename(temp,winPrefs);
      return settings();
    }
    let value=dir, key='defaultProjectDirectory';
    if(action==='install'){
      key=app?'installedWorkbenchPath':'installedWebWorkbenchPath';
      value=path.join(dir,app?path.basename(app):'重子工作台');
      const origin=await realpath(app||root);
      if(value!==origin){
        if(dir===origin||dir.startsWith(origin+path.sep)||await exists(value))throw Error('请选择工作台以外、尚未安装同名工作台的目录。');
        const temp=await mkdtemp(path.join(dir,'.workbench-'));
        try{
          const stage=path.join(temp,path.basename(value));
          if(app){
            await run('/usr/bin/ditto',[app,stage]);await run('/usr/bin/codesign',['--verify','--strict',stage]);
          }else{
            const manifest=JSON.parse(await readFile(path.join(root,'release-files.json'),'utf8'));
            await mkdir(path.join(stage,'public'),{recursive:true});
            const names=[...manifest.files,...manifest.public.map(f=>'public/'+f)];
            if(await exists(path.join(root,'public/support-qr.png')))names.push('public/support-qr.png');
            for(const f of names)await copyFile(path.join(root,f),path.join(stage,f));
            if(await exists(path.join(root,'runtime')))await cp(path.join(root,'runtime'),path.join(stage,'runtime'),{recursive:true,verbatimSymlinks:true});
            const release=await readFile(path.join(root,'VERSION.json'),'utf8').catch(error=>{
              if(error.code!=='ENOENT')throw error;
              return readFile(path.join(root,'..','VERSION.json'),'utf8');
            });
            const {version,build}=JSON.parse(release);
            await writeFile(path.join(stage,'VERSION.json'),JSON.stringify({version,build})+'\n');
            for(const f of ['README.md','使用技能','启动配置提示词.txt'])if(await exists(path.join(root,f)))await cp(path.join(root,f),path.join(stage,f),{recursive:true});
          }
          await rename(stage,value);
        }finally{await rm(temp,{recursive:true,force:true});}
      }
    }
    await run('/usr/bin/defaults',['write',domain,key,'-string',value]);
    if(key==='defaultProjectDirectory'){cachedDefaultRoot=value;cachedDefaultAt=Date.now();}
    return settings();
  }finally{pickerOpen=false;}
}

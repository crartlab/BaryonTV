import {execFile, spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {openAsBlob} from 'node:fs';
import {mkdtemp, rm, stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {durationOf, extOf, types} from './media.mjs';

const run = promisify(execFile);
const service = 'studio.zhongzi.dashscope';
export const keyMode = process.env.DASHSCOPE_API_KEY?.trim() ? 'environment' : process.platform === 'darwin' ? 'keychain' : 'manual';

export function workspaceHost(value) {
  const host = String(value || '').trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '');
  if (!/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.(cn-beijing|ap-southeast-1|ap-northeast-1|eu-central-1|us-east-1|cn-hongkong)\.maas\.aliyuncs\.com$/.test(host)) {
    throw Error('请从百炼「业务空间管理」复制本空间的 API Host（含地域的专属域名）');
  }
  return host;
}
export function configured() {
  if (keyMode === 'environment') {
    try { return Boolean(workspaceHost(process.env.DASHSCOPE_API_HOST)); } catch { return false; }
  }
  return keyMode === 'keychain' && spawnSync('/usr/bin/security', ['find-generic-password','-s',service,'-a','api'], {stdio:'ignore', timeout:4000}).status === 0;
}

let saved;
export function invalidateCredential() { saved = undefined; }
export async function apiKey() { return (await credentials()).key; }
async function credentials() {
  if (keyMode === 'environment') return {host:workspaceHost(process.env.DASHSCOPE_API_HOST), key:process.env.DASHSCOPE_API_KEY.trim()};
  if (!saved) {
    const result = await run('/usr/bin/security', ['find-generic-password','-s',service,'-a','api','-w'], {timeout:10000})
      .catch(() => { throw Error('请在设置中配置阿里云百炼业务空间和 API Key'); });
    const pair = JSON.parse(result.stdout.trim());
    saved = {host:workspaceHost(pair.host), key:pair.key};
  }
  return saved;
}

async function request(account, endpoint, options = {}) {
  const response = await fetch('https://' + account.host + '/api/v1' + endpoint, {
    ...options, headers:{Authorization:'Bearer ' + account.key, 'Content-Type':'application/json', ...options.headers},
    redirect:'error', signal:AbortSignal.timeout(60000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.code) {
    const detail = [data.code, data.message].filter(Boolean).join(' · ').slice(0,250);
    throw Object.assign(Error('阿里云百炼 ' + response.status + (detail ? ' · ' + detail : '')), {transient: response.status === 429 || response.status >= 500});
  }
  return data;
}

async function upload(account, model, file, type) {
  const {data:p} = await request(account, '/uploads?action=getPolicy&model=' + encodeURIComponent(model));
  if (!p?.upload_dir || !p.signature || !p.policy) throw Error('百炼未返回有效的素材上传凭证');
  const destination = new URL(p.upload_host);
  if (destination.protocol !== 'https:' || !destination.hostname.endsWith('.aliyuncs.com')) throw Error('百炼素材上传地址无效');
  const filename = randomUUID() + path.extname(file);
  const key = p.upload_dir + '/' + filename;
  const form = new FormData();
  const fields = {OSSAccessKeyId:p.oss_access_key_id, Signature:p.signature, policy:p.policy,
    'x-oss-object-acl':p.x_oss_object_acl, 'x-oss-forbid-overwrite':p.x_oss_forbid_overwrite, key, success_action_status:'200'};
  for (const [name,value] of Object.entries(fields)) form.append(name,value);
  form.append('file', await openAsBlob(file,{type}), filename);
  const response = await fetch(destination,{method:'POST',body:form,redirect:'error',signal:AbortSignal.timeout(300000)});
  if (!response.ok) throw Error('百炼参考素材上传失败（HTTP ' + response.status + '）');
  return 'oss://' + key;
}

const roles = {image:'reference_image',video:'reference_video',audio:'reference_audio',firstFrame:'first_frame',lastFrame:'last_frame'};
async function mediaInputs(account, cfg, refs, folder, ffmpeg) {
  const inputs = [], seconds = {audio:0,video:0};
  let temp;
  try {
    for (const {role,node} of refs) {
      if (role === 'prompt') continue;
      let file = path.join(folder, node.file), ext = extOf(file);
      if (role === 'audio' || role === 'video') {
        if (ffmpeg) {
          const duration = await durationOf(ffmpeg,file);
          seconds[role] += duration;
          if (duration < 2 || seconds[role] > 45.01) throw Error('HappyWan 每段参考音视频至少 2 秒，各类型总时长上限 45 秒');
        }
        if (role === 'audio' && !['mp3','wav'].includes(ext)) {
          if (!ffmpeg) throw Error('该参考音频需要 FFmpeg 转为 MP3，或直接接入 MP3/WAV');
          temp ??= await mkdtemp(path.join(os.tmpdir(),'happywan-'));
          const output = path.join(temp,randomUUID()+'.mp3');
          await run(ffmpeg,['-nostdin','-v','error','-i',file,'-vn','-c:a','libmp3lame','-b:a','192k',output],{timeout:120000});
          file = output; ext = 'mp3';
        }
      } else if (!['jpg','jpeg','png','webp','gif'].includes(ext)) {
        throw Error('HappyWan 参考图请使用 JPG、PNG、WebP 或 GIF');
      }
      const limit = role === 'video' ? 200 : role === 'audio' ? 15 : 30;
      if ((await stat(file)).size > limit*1024*1024) throw Error('HappyWan 单个参考素材超过 '+limit+' MB');
      inputs.push({type:roles[role],file,mime:types[ext]});
    }
    const media = [];
    for (const i of inputs) media.push({type:i.type,url:await upload(account,cfg.model,i.file,i.mime)});
    return media;
  } finally { if (temp) await rm(temp,{recursive:true,force:true}); }
}

export async function submit(node, refs, folder, ffmpeg) {
  const account = await credentials(), cfg = node.config;
  if (Array.from(node.text).length > 25000) throw Error('合并后的 HappyWan 提示词超过 25000 字，请缩短输入便签');
  const media = await mediaInputs(account,cfg,refs,folder,ffmpeg);
  const taskType = cfg.taskType === 'auto' && media.some(i=>i.type.startsWith('reference_')) ? 'reference' : cfg.taskType;
  const data = await request(account,'/services/aigc/video-generation/video-synthesis',{
    method:'POST',headers:{'X-DashScope-Async':'enable',...(media.length?{'X-DashScope-OssResourceResolve':'enable'}:{})},
    body:JSON.stringify({model:cfg.model,input:{prompt:node.text,...(media.length?{media}:{})},
      parameters:{reference_task_type:taskType,resolution:cfg.resolution.toUpperCase(),ratio:cfg.ratio,duration:cfg.duration,audio:cfg.audio}})
  });
  if (!data.output?.task_id) throw Error('百炼未返回任务编号，请在百炼控制台核对记录');
  return {status:'running',id:data.output.task_id,providerHost:account.host};
}

export async function query(node) {
  const account = await credentials();
  if (node.providerHost !== account.host) throw Object.assign(Error('请切回提交该任务时使用的百炼业务空间'),{transient:true});
  const {output, usage} = await request(account,'/tasks/'+encodeURIComponent(node.remote));
  switch (output?.task_status) {
    case 'PENDING': case 'RUNNING': return {status:'running',id:node.remote};
    case 'SUCCEEDED':
      if (!output.video_url) throw Error('百炼任务完成但未返回视频地址');
      return {status:'succeeded',id:node.remote,results:[{url:output.video_url}],usage};
    case 'UNKNOWN': throw Error('百炼任务已过期或不存在');
    case 'FAILED': case 'CANCELED': throw Error('百炼任务'+(output.task_status==='CANCELED'?'已取消':'失败')+' · '+(output.message||output.code||node.remote));
    default: throw Error('百炼返回无法识别的任务状态');
  }
}

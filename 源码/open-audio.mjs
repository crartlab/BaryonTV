import {python} from './workspace-folders.mjs';
import {execFile} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {rm} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {extOf, storeMedia} from './media.mjs';

const run = promisify(execFile);

const ALLOWED_STREAM_DOMAINS = [
  'freesound.org',
  'jamendo.com',
  'wikimedia.org',
  'ccmixter.org',
  'archive.org',
  'openverse.org',
];

export function isAllowedAudioUrl(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { return false; }
  if (!['http:', 'https:'].includes(u.protocol)) return false;
  const host = u.hostname.toLowerCase();
  return ALLOWED_STREAM_DOMAINS.some(d => host === d || host.endsWith('.' + d));
}

async function runBridge(appDir, dataDir, args, timeout = 30000) {
  try {
    const {stdout} = await run(python, [path.join(appDir, 'open_audio.py'), ...args], {
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      env: {...process.env, ZTV_DATA: dataDir},
    });
    return JSON.parse(stdout);
  } catch (err) {
    let msg = err.stderr || err.message || '开源音频请求失败';
    try {
      const parsed = JSON.parse(String(err.stderr || '').trim());
      if (parsed.error) msg = parsed.error;
    } catch {}
    throw Error(String(msg).trim().slice(0, 260));
  }
}

export async function listOpenAudioSources(appDir, dataDir) {
  return runBridge(appDir, dataDir, ['sources'], 8000);
}

export async function searchOpenAudio(appDir, dataDir, opts) {
  const args = [
    'search',
    '--query', String(opts.query || '').trim(),
    '--kind', ['music', 'sfx', 'all'].includes(opts.kind) ? opts.kind : 'music',
    '--commercial', opts.commercial === false ? '0' : '1',
    '--limit', String(Math.max(1, Math.min(Number(opts.limit) || 10, 20))),
  ];
  if (opts.sources) args.push('--sources', String(opts.sources));
  if (opts.minSec != null && opts.minSec !== '') args.push('--min-sec', String(opts.minSec));
  if (opts.maxSec != null && opts.maxSec !== '') args.push('--max-sec', String(opts.maxSec));
  return runBridge(appDir, dataDir, args, 28000);
}

export async function downloadOpenAudioToMedia(appDir, dataDir, mediaDir, {track, trackId, convertM4a = true}) {
  const args = ['download', '--convert-m4a', convertM4a ? '1' : '0'];
  if (track) args.push('--track-json', JSON.stringify(track));
  else if (trackId) args.push('--track-id', String(trackId));
  else throw Error('缺少目标音频信息');

  const rec = await runBridge(appDir, dataDir, args, 90000);
  const localFile = rec.path;
  const media = await storeMedia(mediaDir, createReadStream(localFile), extOf(localFile));
  // 清理非转码重复缓存保留最新即可；媒体本身已持久化到 mediaDir 并触发项目归档
  void rm(localFile, {force: true}).catch(() => {});
  return {
    media,
    name: rec.filename,
    durationSec: rec.duration_sec,
    track: rec.track,
  };
}

export async function streamOpenAudio(req, res, rawUrl) {
  if (!isAllowedAudioUrl(rawUrl)) {
    res.writeHead(400, {'Content-Type': 'application/json; charset=utf-8'});
    return res.end(JSON.stringify({error: '无效或未授权的开源音频地址'}));
  }
  const headers = rawUrl.toLowerCase().includes('ccmixter.org')
    ? {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Referer: 'https://ccmixter.org/',
        Accept: '*/*',
      }
    : {'User-Agent': 'ZhongziWorkbenchAudio/1.0', Accept: '*/*'};
  if (req.headers.range) headers.Range = req.headers.range;

  const controller = new AbortController();
  req.on('close', () => controller.abort());
  try {
    const upstream = await fetch(rawUrl, {headers, redirect: 'follow', signal: controller.signal});
    if (!upstream.ok && upstream.status !== 206) {
      res.writeHead(502, {'Content-Type': 'application/json; charset=utf-8'});
      return res.end(JSON.stringify({error: '试听源返回 HTTP ' + upstream.status}));
    }
    const outHeaders = {'Cache-Control': 'no-store'};
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = upstream.headers.get(h);
      if (v) outHeaders[h] = v;
    }
    res.writeHead(upstream.status, outHeaders);
    if (req.method === 'HEAD' || !upstream.body) return res.end();
    for await (const chunk of upstream.body) {
      if (res.destroyed) break;
      res.write(chunk);
    }
    res.end();
  } catch (err) {
    if (!res.headersSent && !res.destroyed) {
      res.writeHead(502, {'Content-Type': 'application/json; charset=utf-8'});
      res.end(JSON.stringify({error: '试听流连接失败：' + (err.message || '')}));
    }
  }
}

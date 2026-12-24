import {python} from './workspace-folders.mjs';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtemp, readFile, rename, rm, stat, writeFile, copyFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {styleSettings} from './eva.mjs';
import {extOf, types} from './media.mjs';

const run = promisify(execFile);
const STRIP_NODE_FIELDS = new Set(['originUrl', 'remote', 'evaTrace', 'runKey', 'importKey', 'next', 'progress', 'version']);

function safeFilename(value) {
  return String(value || '')
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 60)
    .replace(/[. ]+$/g, '') || '未命名画布';
}

function sanitizeNodeForExport(node) {
  const copy = {};
  for (const [k, v] of Object.entries(node)) {
    if (STRIP_NODE_FIELDS.has(k)) continue;
    copy[k] = v;
  }
  // Never export in-flight remote jobs as "running" to another machine.
  if (copy.status === 'running' || copy.status === 'submitting') {
    copy.status = copy.kind === 'generator' ? 'idle' : 'failed';
    if (copy.kind !== 'generator' && !copy.error) copy.error = '导出时原任务尚未完成';
  }
  return copy;
}

function collectMediaRefs(nodes) {
  const files = new Set();
  for (const n of nodes) {
    if (typeof n.file === 'string' && n.file) files.add(n.file);
    if (n.modelOriginal && typeof n.modelOriginal.file === 'string' && n.modelOriginal.file) {
      files.add(n.modelOriginal.file);
    }
  }
  return [...files];
}

async function moveOrCopy(src, dest) {
  try {
    await rename(src, dest);
  } catch (error) {
    if (error.code !== 'EXDEV') throw error;
    await copyFile(src, dest);
    await rm(src, {force: true});
  }
}

export function boardPackager({db, root, mediaDir, list, cuts, archive, getDefaultRoot, selectionTransaction}) {
  const script = path.join(root, 'board_package.py');
  const getBoard = db.prepare('SELECT id,title FROM boards WHERE id=?');
  const getRule = db.prepare('SELECT suffix FROM board_prompt_rules WHERE board=?');
  const getCounter = db.prepare('SELECT last_number FROM output_counters WHERE generator=?');

  async function exportBoard(boardId) {
    const b = getBoard.get(boardId);
    if (!b) throw Object.assign(Error('画布不存在'), {status: 404});
    const rawNodes = list(boardId);
    const nodes = rawNodes.map(sanitizeNodeForExport);
    const outputCounters = {};
    for (const n of rawNodes) {
      const c = getCounter.get(n.id);
      if (c && Number.isInteger(c.last_number)) outputCounters[n.id] = c.last_number;
    }
    const visualPromptRule = getRule.get(boardId)?.suffix || '';
    const roughcut = cuts.draft(boardId);
    const mediaList = [];
    for (const file of collectMediaRefs(nodes)) {
      const src = path.join(mediaDir, file);
      if ((await stat(src).catch(() => null))?.isFile()) {
        mediaList.push({file, src});
      }
    }

    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ztv-export-'));
    const specPath = path.join(tempDir, 'spec.json');
    const filename = safeFilename(b.title) + '.ztv';
    const outPath = path.join(tempDir, filename);
    const manifest = {
      format: 'zhongzi-workbench-board',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      board: {
        id: b.id,
        title: b.title,
        visualPromptRule,
        mjStyle:db.prepare('SELECT sref,sw FROM board_mj_styles WHERE board=?').get(boardId),
      },
      nodes,
      outputCounters,
      roughcut: roughcut ? {ratio: roughcut.ratio, clips: roughcut.clips} : null,
    };
    try {
      await writeFile(specPath, JSON.stringify({manifest, media: mediaList}), 'utf8');
      await run(python, [script, 'pack', specPath, outPath], {maxBuffer: 16 * 1024 * 1024});
      await rm(specPath, {force: true});
      const info = await stat(outPath);
      return {
        filePath: outPath,
        filename,
        size: info.size,
        cleanup: () => rm(tempDir, {recursive: true, force: true}).catch(() => {}),
      };
    } catch (error) {
      await rm(tempDir, {recursive: true, force: true}).catch(() => {});
      throw Error('导出画布失败：' + (error.stderr || error.message).trim());
    }
  }

  async function pickUniqueDefaultFolder(defaultRoot, title) {
    const base = safeFilename(title);
    let candidate = path.join(defaultRoot, base);
    if (!(await stat(candidate).catch(() => null))) return candidate;
    for (let i = 2; i < 1000; i++) {
      candidate = path.join(defaultRoot, `${base} (${i})`);
      if (!(await stat(candidate).catch(() => null))) return candidate;
    }
    return path.join(defaultRoot, `${base}-${randomUUID().slice(0, 6)}`);
  }

  function remapDesk(desk, idMap) {
    if (!desk || typeof desk !== 'object') return desk;
    const remapClips = clips =>
      Array.isArray(clips)
        ? clips.filter(c => c && typeof c.source === 'string' && idMap.has(c.source)).map(c => ({...c, source: idMap.get(c.source)}))
        : [];
    const next = {
      ...desk,
      picture: remapClips(desk.picture),
      voice: remapClips(desk.voice),
      music: remapClips(desk.music),
    };
    if (Array.isArray(desk.lanes)) {
      next.lanes = desk.lanes.map(lane => ({...lane, clips: remapClips(lane.clips)}));
    }
    return next;
  }

  async function importBoard(zipPath, {titleOverride = '', projectFolder = '', category = ''} = {}) {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ztv-import-'));
    const movedMedia = [];
    try {
      let unpackOut;
      try {
        const {stdout} = await run(python, [script, 'unpack', zipPath, tempDir], {maxBuffer: 32 * 1024 * 1024});
        unpackOut = JSON.parse(stdout);
      } catch (error) {
        throw Object.assign(Error((error.stderr || error.message).trim() || '画布包解析失败'), {status: 400});
      }

      const manifest = JSON.parse(await readFile(unpackOut.manifestPath, 'utf8'));
      const rawNodes = Array.isArray(manifest.nodes) ? manifest.nodes : [];
      const title = String(titleOverride || manifest.board?.title || '导入的画布').trim().slice(0, 100) || '导入的画布';
      const newBoardId = randomUUID();

      // 1. Remap all node IDs & media filenames so repeated/cross-device imports never collide.
      const idMap = new Map();
      for (const n of rawNodes) {
        if (n && typeof n.id === 'string' && n.id) idMap.set(n.id, randomUUID());
      }

      const fileMap = new Map();
      async function installMediaFile(oldFile) {
        if (!oldFile || typeof oldFile !== 'string') return null;
        if (fileMap.has(oldFile)) return fileMap.get(oldFile);
        const extracted = unpackOut.media?.[oldFile];
        if (!extracted) return null;
        const ext = extOf(oldFile);
        if (!Object.hasOwn(types, ext)) return null;
        const freshName = `${randomUUID()}.${ext}`;
        const dest = path.join(mediaDir, freshName);
        await moveOrCopy(extracted.path, dest);
        movedMedia.push(dest);
        const entry = {file: freshName, size: extracted.size};
        fileMap.set(oldFile, entry);
        return entry;
      }

      const preparedNodes = [];
      for (const raw of rawNodes) {
        if (!raw || typeof raw !== 'object' || typeof raw.kind !== 'string') continue;
        const newId = idMap.get(raw.id) || randomUUID();
        const node = {};
        for (const [k, v] of Object.entries(raw)) {
          if (STRIP_NODE_FIELDS.has(k)) continue;
          node[k] = v;
        }
        // External packages carry no MJ task credentials. Do not bind a
        // reference to the exporting board or silently use another local image.
        if (node.config?.route === 'midjourney' && String(node.config.sref).startsWith('image:')) {
          delete node.config.sref;delete node.config.sw;
        }
        node.id = newId;
        node.board = newBoardId;
        node.version = 1;
        if (node.parent) {
          node.parent = idMap.get(node.parent) || null;
        }
        if (Array.isArray(node.inputs)) {
          node.inputs = node.inputs
            .filter(edge => edge && typeof edge.source === 'string' && idMap.has(edge.source))
            .map(edge => ({...edge, source: idMap.get(edge.source)}));
        }
        if (node.kind === 'desk' && node.cut) {
          node.cut = remapDesk(node.cut, idMap);
        }
        if (node.kind === 'desk' && node.desk) {
          node.desk = remapDesk(node.desk, idMap);
        }
        if (typeof node.file === 'string' && node.file) {
          const installed = await installMediaFile(node.file);
          if (installed) {
            node.file = installed.file;
            node.size = installed.size;
          } else {
            delete node.file;
            node.status = 'failed';
            node.error = '画布包缺少该素材文件';
          }
        }
        if (node.modelOriginal && typeof node.modelOriginal.file === 'string') {
          const installedOrig = await installMediaFile(node.modelOriginal.file);
          if (installedOrig) {
            node.modelOriginal = {...node.modelOriginal, file: installedOrig.file, size: installedOrig.size};
          } else {
            delete node.modelOriginal;
          }
        }
        preparedNodes.push(node);
      }

      // 2. Bind folder (default directory by default so import is instant and self-contained).
      const defaultRoot = await getDefaultRoot(true);
      let boundProject = null;
      let boundCategory = category || 'default';
      let archiveWarning = '';
      try {
        if (projectFolder) {
          boundProject = await archive.binding(projectFolder, {create: boundCategory === 'default'});
          boundCategory = category || archive.classify(path.isAbsolute(boundProject) ? boundProject : null, defaultRoot);
        } else {
          const targetDir = await pickUniqueDefaultFolder(defaultRoot, title);
          boundProject = await archive.binding(targetDir, {create: true});
          boundCategory = 'default';
        }
      } catch {
        boundProject = null;
        boundCategory = 'default';
        archiveWarning = '画布已导入，但本地归档目录暂不可写。';
      }

      // 3. Persist board, nodes, counters, visual prompt rule, and roughcut atomically.
      selectionTransaction(() => {
        db.prepare('INSERT INTO boards VALUES(?,?)').run(newBoardId, title);
        if (boundProject) db.prepare('INSERT INTO archive_projects VALUES(?,?)').run(newBoardId, boundProject);
        db.prepare('INSERT INTO board_categories VALUES(?,?) ON CONFLICT(board) DO UPDATE SET category=excluded.category').run(newBoardId, boundCategory);

        const insertNode = db.prepare('INSERT INTO nodes VALUES(?,?,?)');
        for (const node of preparedNodes) {
          insertNode.run(node.id, newBoardId, JSON.stringify(node));
        }

        const counters = manifest.outputCounters;
        if (counters && typeof counters === 'object') {
          const insertCounter = db.prepare('INSERT INTO output_counters VALUES(?,?) ON CONFLICT(generator) DO UPDATE SET last_number=excluded.last_number');
          for (const [oldGenId, count] of Object.entries(counters)) {
            const mapped = idMap.get(oldGenId);
            if (mapped && Number.isInteger(count) && count > 0) insertCounter.run(mapped, count);
          }
        }

        const rule = typeof manifest.board?.visualPromptRule === 'string' ? manifest.board.visualPromptRule.trim() : '';
        if (rule) {
          db.prepare('INSERT INTO board_prompt_rules VALUES(?,?) ON CONFLICT(board) DO UPDATE SET suffix=excluded.suffix').run(newBoardId, rule);
        }

        const style = manifest.board?.mjStyle;
        if (style?.sref && !String(style.sref).startsWith('image:')) {
          const {sref,sw} = styleSettings(style);
          db.prepare('INSERT INTO board_mj_styles VALUES(?,?,?)').run(newBoardId,sref,sw);
        } else if (style?.sref) {
          archiveWarning += '原 MJ 风格图缺少原任务，已保留图片，请重新设定风格参考。';
        }
        const rc = manifest.roughcut;
        if (rc && typeof rc === 'object' && Array.isArray(rc.clips) && rc.clips.length) {
          const clips = rc.clips
            .filter(c => c && typeof c.source === 'string' && idMap.has(c.source))
            .map(c => ({...c, source: idMap.get(c.source)}));
          if (clips.length) {
            const ratio = ['16:9', '9:16', '1:1'].includes(rc.ratio) ? rc.ratio : '16:9';
            db.prepare('INSERT INTO roughcuts VALUES(?,1,?) ON CONFLICT(board) DO UPDATE SET version=1,body=excluded.body')
              .run(newBoardId, JSON.stringify({ratio, clips}));
          }
        }
      });

      if (boundProject) {
        try {
          await archive.runSync(newBoardId);
        } catch {
          archiveWarning = '画布已导入，项目文件夹归档将稍后自动重试。';
        }
      }

      const stateInfo = await archive.info(newBoardId, defaultRoot);
      return {
        id: newBoardId,
        title,
        folder: stateInfo.folder,
        category: stateInfo.category,
        boards: stateInfo.boards,
        nodeCount: preparedNodes.length,
        mediaCount: fileMap.size,
        ...(archiveWarning ? {archiveWarning} : {}),
      };
    } catch (error) {
      for (const file of movedMedia) await rm(file, {force: true}).catch(() => {});
      throw error;
    } finally {
      await rm(tempDir, {recursive: true, force: true}).catch(() => {});
    }
  }

  return {exportBoard, importBoard};
}

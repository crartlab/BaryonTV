import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {projectPath,projectPathParts} from '../源码/public/project-menu.js';

test('Windows 盘符、空格与中文路径沿用服务端目录分隔符',()=>{
  for(const root of ['C:\\','D:\\素材 库\\','E:/片场/镜头','C:\\Users\\小明\\OneDrive\\文档\\重子工作台']){
    const folder=projectPath(root,'镜头 02');
    assert.equal(folder,path.win32.join(root,'镜头 02'));
    assert.equal(projectPathParts(folder).name,'镜头 02');
    assert.equal(projectPathParts(folder).parent,projectPathParts(root).full);
  }
});
test('Windows 共享文件夹保留双反斜杠及共享名',()=>{
  const root='\\\\studio\\共享素材\\分镜';
  assert.equal(projectPath(root,'第一场'),path.win32.join(root,'第一场'));
  assert.equal(projectPathParts(root+'\\').name,'分镜');
});
test('Mac 外置盘和卷根目录支持中文、空格和反斜杠文件名',()=>{
  for(const root of ['/','/mnt/外置 SSD/片场/','/home/test/Documents/重子工作台','/mnt/外置/ABC\\DEF']){
    assert.equal(projectPath(root,'分镜'),path.posix.join(root,'分镜'));
    assert.equal(projectPathParts(projectPath(root,'分镜')).parent,projectPathParts(root).full);
  }
});

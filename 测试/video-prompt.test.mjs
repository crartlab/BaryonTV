import test from 'node:test';
import assert from 'node:assert/strict';
import {videoPromptPrefix,videoPrompt,videoPromptBody} from '../源码/public/video-prompt.js';
import {composeVideoPrompt} from '../源码/public/cinema-skills.js';

const old = '视频画面中禁止出现文字字幕、烧录字幕、禁止背景配乐、背景音乐';
const rule = '视频画面中禁止出现文字字幕、烧录字幕。禁止背景配乐、背景音乐。允许同期声、氛围音效。';
const shot = '风声渐弱，鞋跟敲墙两下。\n\n她说「我才敲了两下……」';

test('每条视频开头明确禁字幕与音乐，允许同期声、氛围音效',()=>{
  assert.equal(videoPromptPrefix,rule);
  assert.equal(videoPrompt(''),rule+'\n');
  assert.equal(videoPrompt(shot),rule+'\n'+shot);
  assert.equal(videoPromptBody(rule),'');
  assert.equal(videoPrompt(shot,2),rule+'\n风声');
});
test('兼容原首行、手动扩展、提示框引号和反复编辑',()=>{
  for(const line of [old,old+'。',old+' 允许同期声、氛围音效',old+'，允许同期声、氛围音效。',rule,'画面中不要出现文字字幕。']){
    const first=videoPrompt('  '+line+'\r\n'+shot);
    assert.equal(first,rule+'\n'+shot);
    assert.equal(videoPrompt(first),first);
    if(line!== '画面中不要出现文字字幕。') assert.equal(videoPrompt('「'+line+'」\n'+shot),first);
  }
  assert.equal(videoPromptBody('「鞋跟声」\n允许同期声、氛围音效，风停两秒。'),'「鞋跟声」\n允许同期声、氛围音效，风停两秒。');
});
test('合并节点、便签、画布规则和摄影指导时只保留一行，静音参数不变',()=>{
  for(const audio of [true,false]){
    const cfg={route:'kling',model:'kling-4.5-preview-J',audio,cinemaSkill:'off'};
    const combined=composeVideoPrompt(old+'\n'+rule+'\n'+shot,cfg,[],old+'\n保留门轴声。').text;
    assert.equal(combined,rule+'\n'+shot+'\n\n保留门轴声。');
    assert.equal(cfg.audio,audio);
    const guided=composeVideoPrompt(combined,{...cfg,cinemaSkill:['camera-lighting']},[],rule).text;
    assert.ok(guided.startsWith(combined));
    assert.equal(guided.split('允许同期声、氛围音效').length,2);
  }
});

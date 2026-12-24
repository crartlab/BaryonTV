export const musicEditor = {
  fields(config,safe){
    const choices=[['instrumental','纯音乐（无人声）'],['lyrics','歌曲 · 自填歌词'],['auto','歌曲 · 自动作词']];
    const options=choices.map(([id,label])=>'<option value="'+id+'" '+(id===config.musicMode?'selected':'')+'>'+label+'</option>');
    return '<label>音乐类型<select name="musicMode">'+options.join('')+'</select></label>'+
      '<label class="musicLyrics">歌词<textarea name="lyrics" aria-label="歌词" maxlength="3500" rows="4" placeholder="可用 [Verse]、[Chorus] 分段">'+safe(config.lyrics||'')+'</textarea></label>';
  },
  update(form,configured){
    const mode=form.elements.musicMode.value,custom=mode==='lyrics';
    form.querySelector('.musicLyrics').hidden=!custom;
    form.elements.text.maxLength=2000;
    form.elements.text.placeholder=custom?'描述曲风、配器或唱法（可选）':'描述风格、情绪、配器和使用场景，或接入文本便签';
    const hint=form.querySelector('.boardPromptRule');
    hint.hidden=configured;
    hint.textContent=configured?'':'请在工作台公告中配置个人 MiniMax API Key。';
    const button=form.querySelector('.runRecipe');
    button.textContent='生成音乐';button.title='使用个人 MiniMax 账户生成 MP3';
  }
};

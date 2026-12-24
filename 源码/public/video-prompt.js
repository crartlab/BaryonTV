export const videoPromptPrefix = '视频画面中禁止出现文字字幕、烧录字幕、禁止背景配乐、背景音乐';
const previousSubtitleRule = '画面中不要出现文字字幕。';

export function videoPromptBody(text) {
  return String(text ?? '').split(/\r?\n/).flatMap(line => {
    const trimmed = line.trim();
    if (trimmed === previousSubtitleRule || trimmed === videoPromptPrefix || trimmed === videoPromptPrefix + '。') return [];
    return [line.replaceAll(videoPromptPrefix + '。', '').replaceAll(videoPromptPrefix, '')];
  }).join('\n').trim();
}

export function videoPrompt(text, bodyLimit = Infinity) {
  const body = videoPromptBody(text).slice(0, bodyLimit);
  return videoPromptPrefix + '\n' + body;
}

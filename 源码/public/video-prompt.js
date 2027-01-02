export const videoPromptPrefix = '视频画面中禁止出现文字字幕、烧录字幕。禁止背景配乐、背景音乐。允许同期声、氛围音效。';
const previousSubtitleRule = '画面中不要出现文字字幕。';
// Accept the former automatic line, the manually extended version and pasted UI quotes.
// Only match the fixed command, leaving the author's own sound cues intact.
const promptRule = /视频画面中禁止出现文字字幕、烧录字幕[、，。]禁止背景配乐、背景音乐(?:[，。、]?[ \t]*允许同期声、氛围音效)?。?/g;
const quotedRule = /^「(.+)」$/;

export function videoPromptBody(text) {
  return String(text ?? '').split(/\r?\n/).flatMap(line => {
    const trimmed = line.trim();
    if (trimmed === previousSubtitleRule) return [];
    const unquoted = trimmed.match(quotedRule)?.[1];
    if (unquoted && !unquoted.replace(promptRule, '').trim()) return [];
    const body = line.replace(promptRule, '');
    return trimmed && !body.trim() ? [] : [body];
  }).join('\n').trim();
}

export function videoPrompt(text, bodyLimit = Infinity) {
  const body = videoPromptBody(text).slice(0, bodyLimit);
  return videoPromptPrefix + '\n' + body;
}

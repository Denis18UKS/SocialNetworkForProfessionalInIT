const atom = '(?:\\p{Emoji_Presentation}|\\p{Extended_Pictographic})(?:\\uFE0F)?\\p{Emoji_Modifier}?';
const source = '(?:\\p{Regional_Indicator}{2}|[0-9#*]\\uFE0F?\\u20E3|'+atom+'(?:[\\u{E0020}-\\u{E007E}]+\\u{E007F})?(?:\\u200D'+atom+')*)';
export const splitEmoji = (text = '') => {
  const value = String(text ?? '');
  const parts = [];
  let cursor = 0;
  for (const match of value.matchAll(new RegExp(source, 'gu'))) {
    const i = match.index;
    if (value[i + match[0].length] === '\uFE0E') continue;
    if (i > cursor) parts.push({type:'text',value:value.slice(cursor,i)});
    parts.push({type:'emoji',value:match[0]});
    cursor = i + match[0].length;
  }
  if (cursor < value.length) parts.push({type:'text',value:value.slice(cursor)});
  return parts;
};
export const isEmojiOnly = (text) => {
  const parts = splitEmoji(text);
  return parts.some(p=>p.type==='emoji') && parts.every(p=>p.type==='emoji'||!p.value.trim());
};
export const emojiCode = (emoji) => Array.from(emoji.includes('\u200D') ? emoji : emoji.replace(/\uFE0F/g,'')).map(c=>c.codePointAt(0).toString(16)).join('-');

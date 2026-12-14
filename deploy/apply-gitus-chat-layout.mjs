import fs from 'node:fs';
function patchLayout(s){
if(s.includes("GITUS_COMPOSER_V2"))return s;
s=s.replace('import { Textarea } from "@/components/ui/textarea";','import ChatComposerInput from "@/components/ChatComposerInput";\n'+(s.includes('import { shouldSendChatOnKeyDown }')?'':'import { shouldSendChatOnKeyDown } from "@/lib/chat-text.mjs";\n')+'// GITUS_COMPOSER_V2');
s=s.replaceAll("max-w-3xl","max-w-5xl");
s=s.replaceAll('className="space-y-1 text-sm"','className="space-y-1 text-[14px] leading-relaxed md:text-[17px]"');
s=s.replaceAll('text-xs font-medium text-gray-500 dark:text-gray-400 mb-1','text-xs md:text-sm font-medium text-gray-500 dark:text-gray-400 mb-1');
s=s.replaceAll('text-xs ${!expression','text-xs md:text-[13px] ${!expression');
s=s.replaceAll('sm:max-w-[80%] sm:p-3','sm:max-w-[80%] sm:p-4');
s=s.replaceAll('max-w-[88%] break-words rounded-lg p-3 sm:max-w-[80%]','min-w-0 max-w-[88%] break-words rounded-lg p-3 sm:max-w-[80%] sm:p-4');
s=s.replace("if (e.key === 'Enter' && !e.shiftKey) {",'if (!e.nativeEvent.isComposing && shouldSendChatOnKeyDown({key:e.key,shiftKey:e.shiftKey,coarsePointer:window.matchMedia("(pointer: coarse)").matches,mobileUserAgent:/Android|iPhone|iPad/i.test(navigator.userAgent),touchPoints:navigator.maxTouchPoints,viewportWidth:window.innerWidth})) {');
s=s.replaceAll('<Textarea','<ChatComposerInput');
s=s.replace('className="min-h-[40px] max-h-[120px] min-w-0 resize-none pr-10 text-[16px]"','');
const a=s.indexOf('<div className="flex min-w-0 items-end gap-1.5 sm:gap-2">',s.indexOf('/* Поле ввода сообщения */'));
const b=s.indexOf('<div className="flex w-full min-w-0 max-w-full items-end gap-2 overflow-hidden">',a);
if(a<0||b<0)throw Error("composer anchors");
const block=s.slice(a,b);
const controlsStart=block.search(/<div(?: data-composer-tools="true")? className="flex items-center gap-1 relative">/);
const controlsEnd=block.indexOf('{/* Обработка отображения аудиофайла */}');
if(controlsStart<0||controlsEnd<0)throw Error("controls anchors");
const controls=block.slice(controlsStart,controlsEnd).trim().replace('flex items-center gap-1 relative','flex shrink-0 items-end gap-0.5 relative');
const mentionStart=block.indexOf('<div className="mb-2 flex flex-wrap');
const mention=mentionStart>=0?block.slice(mentionStart).trim():"";
s=s.slice(0,a)+mention+"\n"+s.slice(b);
s=s.replace('<div className="relative min-w-0 flex-1">\n                                            <ChatComposerInput',controls+'\n                                        <div className="relative min-w-0 flex-1">\n                                            <ChatComposerInput');
return s;
}
for(const p of ['src/pages/Chats.tsx','src/pages/GroupChats.tsx'])fs.writeFileSync(p,patchLayout(fs.readFileSync(p,'utf8')));

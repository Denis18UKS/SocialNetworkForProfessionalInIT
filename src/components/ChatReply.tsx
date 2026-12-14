import { useRef } from "react";
import type { TouchEvent, MouseEvent } from "react";
import { Reply, X } from "lucide-react";
import { isEmojiOnly } from "@/lib/chat-emoji.mjs";
type Message = {id:number;username?:string;message?:string;sticker_id?:number|null;media?:string;file_path?:string;file_name?:string;is_deleted?:boolean|number};
export const isExpressionMessage = (m:Message) => !m.is_deleted && !m.media && !m.file_path && (Boolean(m.sticker_id) || isEmojiOnly(m.message));
const preview = (m?:Message) => {
  if(!m || m.is_deleted) return "Сообщение удалено или недоступно";
  if(m.sticker_id)return "Стикер";
  if(m.message?.trim())return m.message.trim().slice(0,200);
  const path=m.file_name||m.media||m.file_path||"";
  if(/\.(png|jpe?g|gif|webp|avif)$/i.test(path))return "Фото";
  if(/\.(mp4|webm|mov|mkv)$/i.test(path))return "Видео";
  if(/\.(ogg|opus|mp3|wav|m4a)$/i.test(path))return "Аудио / голосовое сообщение";
  return m.file_name||"Вложение";
};
export const ReplyQuote=({message,onJump}:{message?:Message;onJump:()=>void})=><button type="button" disabled={!message||Boolean(message.is_deleted)} onClick={e=>{e.stopPropagation();onJump();}} className="mb-1.5 block w-full min-w-0 max-w-full overflow-hidden rounded-md border-l-2 border-violet-400 bg-black/10 px-2 py-1.5 text-left text-xs dark:bg-white/10 disabled:cursor-default"><span className="block truncate font-semibold">{message&&!message.is_deleted?message.username||"Пользователь":"Ответ на сообщение"}</span><span className="block truncate opacity-85">{preview(message)}</span></button>;
export const ReplyComposer=({message,onCancel,onJump}:{message:Message;onCancel:()=>void;onJump:()=>void})=><div className="mb-2 flex min-w-0 items-center gap-2 rounded-xl border border-border bg-muted/50 px-3 py-2"><Reply className="h-5 w-5 shrink-0 text-primary"/><button type="button" onClick={onJump} className="min-w-0 flex-1 text-left"><span className="block truncate text-xs font-semibold text-primary">Ответ: {message.username||"Пользователь"}</span><span className="block truncate text-sm text-muted-foreground">{preview(message)}</span></button><button type="button" title="Отменить ответ" aria-label="Отменить ответ" onClick={onCancel} className="rounded-full p-2 text-muted-foreground hover:bg-accent"><X className="h-4 w-4"/></button></div>;
export const ReplyAction=({onClick}:{onClick:()=>void})=><button type="button" title="Ответить" aria-label="Ответить" onClick={e=>{e.stopPropagation();onClick();}} className="rounded p-1 opacity-70 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"><Reply className="h-4 w-4"/></button>;
export const useReplyGestures=()=>{
  const start=useRef<{x:number;y:number;t:number}|null>(null);
  return (reply:()=>void)=>({
    onContextMenu:(e:MouseEvent)=>{if((e.target as HTMLElement).closest("a,button,input,textarea,video,audio"))return;e.preventDefault();reply();},
    onTouchStart:(e:TouchEvent)=>{if((e.target as HTMLElement).closest("a,button,input,textarea,video,audio")||e.touches.length!==1){start.current=null;return;}const t=e.touches[0];start.current={x:t.clientX,y:t.clientY,t:Date.now()};},
    onTouchCancel:()=>{start.current=null;},
    onTouchEnd:(e:TouchEvent)=>{const a=start.current;start.current=null;const t=e.changedTouches[0];if(!a||!t)return;const x=t.clientX-a.x,y=t.clientY-a.y;if((Math.abs(x)>55&&Math.abs(y)<30)||(Date.now()-a.t>550&&Math.abs(x)<12&&Math.abs(y)<12))reply();}
  });
};

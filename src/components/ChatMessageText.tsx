import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { splitChatText } from "@/lib/chat-text.mjs";
import { emojiCode, isEmojiOnly, splitEmoji } from "@/lib/chat-emoji.mjs";

const EmojiImage = ({ value, size }: {value:string;size?:number}) => {
  const [failed,setFailed] = useState(false);
  const style = { width: size ? size+"px" : "1.25em", height: size ? size+"px" : "1.25em" };
  if (failed) return <span style={{fontSize:size ? size+"px" : "1.12em",lineHeight:1,fontFamily:'"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'}}>{value}</span>;
  return <img src={"/emoji/twemoji/"+emojiCode(value)+".svg"} alt={value} draggable={false} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={()=>setFailed(true)} style={style} className="inline-block shrink-0 align-[-0.22em] object-contain" />;
};
type Props = {text?:string|null;className?:string;largeEmoji?:boolean};
const ChatMessageText = ({text,className="",largeEmoji=false}:Props) => {
  const navigate = useNavigate();
  const raw = text || "";
  if (largeEmoji && isEmojiOnly(raw)) {
    const items = splitEmoji(raw).filter(p=>p.type==="emoji");
    const size = items.length===1 ? 64 : items.length<=3 ? 48 : items.length<=8 ? 38 : 32;
    return <span className="flex max-w-full flex-wrap items-center justify-start gap-1.5 py-1" aria-label={raw}>{items.map((p,i)=><EmojiImage key={p.value+"-"+i} value={p.value} size={size}/>)}</span>;
  }
  return <span className={"whitespace-pre-wrap break-words [overflow-wrap:anywhere] "+className}>
    {splitChatText(raw).map((part,i)=>{
      if(part.type==="link"){
        let url:URL; try { url=new URL(/^www\./i.test(part.value) ? 'https://'+part.value : part.value); } catch { return <span key={i}>{part.value}</span>; }
        if(!["https:","http:"].includes(url.protocol)) return <span key={i}>{part.value}</span>;
        const internal=url.origin===window.location.origin || (url.protocol==="https:"&&url.host==="socialbird.ru"&&!url.username&&!url.password);
        return <a key={i} href={url.href} target={internal?undefined:"_blank"} rel="noopener noreferrer nofollow ugc" className="font-medium underline decoration-current/60 underline-offset-2 hover:decoration-current" onClick={event=>{event.stopPropagation();if(internal&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();navigate(url.pathname+url.search+url.hash);}}}>{part.value}</a>;
      }
      return <span key={i}>{splitEmoji(part.value).map((p,j)=>p.type==="emoji"?<EmojiImage key={p.value+"-"+j} value={p.value}/>:<span key={j}>{p.value}</span>)}</span>;
    })}
  </span>;
};
export default ChatMessageText;

import {fitChatMenu} from "@/lib/chat-menu-layout.mjs";
import {assetUrl} from "@/lib/settings";
import {isNativeAndroidApp} from "@/lib/screen-share";
import ChatMessageText from "@/components/ChatMessageText";
import StickerBubble from "@/components/StickerBubble";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
import type {MouseEvent,TouchEvent,ReactNode} from "react";
import {createPortal} from "react-dom";
import {Reply,Forward,Pencil,Copy,Pin,Trash2,CheckSquare,SmilePlus,MoreHorizontal,X,Star,Search,Check,UserRound,Users,Send,ChevronLeft,Settings2,Plus,Download} from "lucide-react";
import {toast} from "sonner";
import {chatAction,reactionImageUrl,type Scope,type Reaction,type Destination,type CustomReaction} from "@/lib/chat-actions";
import {emojiCode} from "@/lib/chat-emoji.mjs";
import {confirmDialog} from "@/lib/dialogs";
const defaultQuick=["❤️","👍","😂","🔥","😮","💀"];
type Msg={id:number;username?:string;user_id:number;message?:string;is_deleted?:boolean|number;sticker_id?:number|null;media?:string;file_path?:string;file_name?:string;forward_author?:string|null;edited_at?:string|null};
type Menu={message:Msg;x:number;y:number};
function voiceDownload(m:Msg):{url:string;name:string}|null{
 if(m.is_deleted||m.sticker_id)return null;
 const media=m.media||m.file_path||"",name=String(m.file_name||"");
 if(!media||!/(voice|голос)/i.test(name)||!([media,name].some(v=>/\.(wav|webm|ogg|mp3|m4a|aac|opus|mp4)(?:$|[?#])/i.test(v))))return null;
 try{const u=new URL(assetUrl(media),window.location.href);if(!["http:","https:"].includes(u.protocol))return null;return {url:u.href,name:name.replace(/[\\/\x00-\x1f]/g,"_")||"voice-message"};}catch{return null;}
}
function triggerDownload(url:string,name:string,external=false){
 const link=document.createElement("a");link.href=url;link.download=name;
 if(external){link.target="_blank";link.rel="noopener noreferrer";}
 document.body.appendChild(link);link.click();link.remove();
}
async function downloadVoice(m:Msg){
 const file=voiceDownload(m);if(!file)return;
 // Native Android's DownloadListener accepts HTTPS URLs, not blob URLs.
 if(isNativeAndroidApp()){triggerDownload(file.url,file.name,true);return;}
 const controller=new AbortController(),timer=window.setTimeout(()=>controller.abort(),30000);
 try{
  const response=await fetch(file.url,{signal:controller.signal,credentials:"omit"});
  if(!response.ok)throw Error("HTTP "+response.status);
  const objectUrl=URL.createObjectURL(await response.blob());
  triggerDownload(objectUrl,file.name);window.setTimeout(()=>URL.revokeObjectURL(objectUrl),60000);
 }catch{toast.error("Не удалось скачать голосовое сообщение. Повторите попытку.");}
 finally{window.clearTimeout(timer);}
}
const readKeys=(key:string,fallback:string[])=>{try{const a=JSON.parse(localStorage.getItem(key)||"null");return Array.isArray(a)?a.filter(x=>typeof x==="string").slice(0,60):fallback;}catch{return fallback;}};
function ReactionIcon({value,name,large=false}:{value:string;name?:string|null;large?:boolean}){
 const custom=value.startsWith("c:");
 const [failed,setFailed]=useState(false),[blob,setBlob]=useState("");
 useEffect(()=>{setFailed(false);setBlob("");if(!custom)return;let active=true,url="";const controller=new AbortController();fetch(reactionImageUrl(value),{headers:{Authorization:"Bearer "+localStorage.getItem("token")},signal:controller.signal}).then(r=>{if(!r.ok)throw Error("image");return r.blob();}).then(data=>{if(!active)return;url=URL.createObjectURL(data);setBlob(url);}).catch(()=>{if(active)setFailed(true);});return()=>{active=false;controller.abort();if(url)URL.revokeObjectURL(url);};},[value,custom]);
 if(failed||(custom&&!blob))return <span>{custom?name||"✦":value}</span>;
 return <img alt={name||value} src={custom?blob:"/emoji/twemoji/"+emojiCode(value)+".svg"} loading="lazy" decoding="async" className={"inline-block shrink-0 object-contain "+(large?"h-8 w-8":"h-5 w-5")} onError={()=>setFailed(true)} draggable={false}/>;
}
function Modal({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}){
 return createPortal(<div className="fixed inset-0 z-[2147483010] flex items-center justify-center bg-black/50 p-3" onClick={onClose}><section role="dialog" aria-modal="true" className="max-h-[90dvh] w-full max-w-lg overflow-auto rounded-2xl border border-border bg-background p-4 text-foreground shadow-xl" onClick={e=>e.stopPropagation()}><div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold">{title}</h2><button aria-label="Закрыть" onClick={onClose}><X className="h-5 w-5"/></button></div>{children}</section></div>,document.body);
}

function ChatContextMenu({menu,onClose,children}:{menu:Menu;onClose:()=>void;children:ReactNode}){
 const ref=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  const el=ref.current;if(!el)return;
  const place=()=>{
   const v=window.visualViewport;
   const viewport={left:v?.offsetLeft||0,top:v?.offsetTop||0,width:v?.width||document.documentElement.clientWidth,height:v?.height||document.documentElement.clientHeight};
   el.style.maxWidth=Math.max(0,viewport.width-16)+"px";
   el.style.maxHeight=Math.max(0,viewport.height-16)+"px";
   const rect=el.getBoundingClientRect();
   const pos=fitChatMenu(menu,{width:rect.width,height:rect.height},viewport);
   el.style.left=pos.left+"px";el.style.top=pos.top+"px";el.style.visibility="visible";
  };
  place();const observer=new ResizeObserver(place);observer.observe(el);
  window.addEventListener("resize",place);window.visualViewport?.addEventListener("resize",place);window.visualViewport?.addEventListener("scroll",place);
  const esc=(event:KeyboardEvent)=>{if(event.key==="Escape"){event.preventDefault();onClose();}};
  document.addEventListener("keydown",esc);
  return()=>{observer.disconnect();window.removeEventListener("resize",place);window.visualViewport?.removeEventListener("resize",place);window.visualViewport?.removeEventListener("scroll",place);document.removeEventListener("keydown",esc);};
 },[menu]);
 return createPortal(<div className="fixed inset-0 z-[2147483001]" onClick={onClose} onContextMenu={e=>{e.preventDefault();onClose();}}><div ref={ref} role="menu" style={{left:0,top:0,visibility:"hidden"}} className="fixed w-[260px] overflow-y-auto overscroll-contain rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-2xl" onClick={e=>e.stopPropagation()} onContextMenu={e=>e.preventDefault()}>{children}</div></div>,document.body);
}

function ForwardDialog({scope,chatId,messages,onClose,onSent}:{scope:Scope;chatId:number;messages:Msg[];onClose:()=>void;onSent:(dst:Destination,rows:Msg[])=>void}){
 const [destinations,setDestinations]=useState<Destination[]>([]),[query,setQuery]=useState(""),[selected,setSelected]=useState<Destination|null>(null),[hideAuthor,setHideAuthor]=useState(false),[hideCaption,setHideCaption]=useState(false),[comment,setComment]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(""),[filter,setFilter]=useState<"all"|"personal"|"group">("all");
 const load=()=>{setLoading(true);setError("");chatAction<Destination[]>("destinations").then(setDestinations).catch(e=>setError(e.message||"Не удалось загрузить чаты")).finally(()=>setLoading(false));};
 useEffect(load,[]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==="Escape"&&!busy)onClose();};document.addEventListener("keydown",key);return()=>document.removeEventListener("keydown",key);},[busy,onClose]);
 const submit=async()=>{if(!selected||busy)return;setBusy(true);try{const out=await chatAction<{messages:Msg[]}>("forward","POST",{source:{scope,chatId},destination:{scope:selected.scope,chatId:selected.id},messageIds:messages.map(m=>m.id),hideAuthor,hideCaption,comment});onSent(selected,out.messages);}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}};
 const list=destinations.filter(d=>(filter==="all"||d.scope===filter)&&String(d.name||"").toLowerCase().includes(query.trim().toLowerCase()));
 const hasMedia=messages.some(m=>m.media||m.file_path||m.sticker_id);
 const close=()=>{if(!busy)onClose();};
 return createPortal(<div className="fixed inset-0 z-[2147483010] flex items-center justify-center bg-black/55 p-2 backdrop-blur-[2px] sm:p-5" onClick={close}>
 <section role="dialog" aria-modal="true" aria-labelledby="forward-title" className="flex max-h-[calc(100dvh-16px)] w-full max-w-[460px] flex-col overflow-hidden rounded-2xl border border-border bg-background text-foreground shadow-2xl" onClick={e=>e.stopPropagation()}>
 <header className="flex shrink-0 items-center gap-3 border-b border-border p-3 sm:p-4"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Forward className="h-5 w-5"/></span><div className="min-w-0 flex-1"><h2 id="forward-title" className="font-semibold">Переслать сообщения</h2><p className="text-xs text-muted-foreground">Выбрано: {messages.length}</p></div><button type="button" disabled={busy} onClick={close} aria-label="Закрыть" className="rounded-lg p-2 hover:bg-muted"><X className="h-5 w-5"/></button></header>
 <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4">
 <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground"/><input autoFocus aria-label="Поиск чатов" placeholder="Поиск людей и групп" value={query} onChange={e=>setQuery(e.target.value)} className="h-10 w-full rounded-xl border border-border bg-muted/40 pl-9 pr-3 text-sm outline-none focus:border-primary"/></div>
 <div className="my-2 flex gap-1">{([["all","Все"],["personal","Личные"],["group","Группы"]] as const).map(([v,label])=><button type="button" key={v} onClick={()=>setFilter(v)} className={"rounded-full px-3 py-1.5 text-xs font-medium "+(filter===v?"bg-primary text-primary-foreground":"bg-muted text-muted-foreground hover:text-foreground")}>{label}</button>)}</div>
 <div className="max-h-[min(30dvh,230px)] min-h-[72px] overflow-y-auto overscroll-contain rounded-xl border border-border p-1">{loading?<p className="p-3 text-sm text-muted-foreground">Загружаем чаты…</p>:error?<div className="p-3 text-sm text-destructive">{error}<button onClick={load} className="ml-2 underline">Повторить</button></div>:list.length?list.map(d=>{const active=selected?.id===d.id&&selected.scope===d.scope;return <button type="button" key={d.scope+d.id} aria-pressed={active} onClick={()=>setSelected(d)} className={"flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left "+(active?"bg-primary/15":"hover:bg-muted")}><span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">{d.scope==="group"?<Users className="h-4 w-4"/>:<UserRound className="h-4 w-4"/>}</span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{d.name}</span><span className="block text-xs text-muted-foreground">{d.scope==="group"?"Группа":"Личный чат"}</span></span><span className={"grid h-5 w-5 shrink-0 place-items-center rounded-full border "+(active?"border-primary bg-primary text-primary-foreground":"border-muted-foreground/30")}>{active&&<Check className="h-3.5 w-3.5"/>}</span></button>}):<p className="p-3 text-sm text-muted-foreground">Чаты не найдены</p>}</div>
 <div className="mt-4"><p className="mb-2 text-xs font-medium text-muted-foreground">Предпросмотр</p><div className="space-y-1.5 rounded-xl bg-muted/50 p-2">{messages.slice(0,3).map(m=><div key={m.id} className="ml-auto w-fit max-w-full rounded-xl bg-[#6E59A5] px-3 py-2 text-sm text-white">{!hideAuthor&&(m.forward_author||m.username)&&<div className="mb-1 text-xs font-medium text-white/75">{m.forward_author||m.username}</div>}{Boolean(m.sticker_id)?<StickerBubble stickerId={Number(m.sticker_id)}/>:Boolean(m.media||m.file_path)?<div className="text-xs text-white/80">{m.file_name||"Вложение"}</div>:null}{m.message&&!(hideCaption&&(m.media||m.file_path||m.sticker_id))&&<div className="max-h-20 overflow-hidden break-words"><ChatMessageText text={m.message}/></div>}</div>)}{messages.length>3&&<p className="text-right text-xs text-muted-foreground">Ещё {messages.length-3}</p>}</div></div>
 <div className="mt-3 divide-y divide-border rounded-xl border border-border px-3">{[{label:"Скрыть имя автора",value:hideAuthor,change:setHideAuthor,disabled:false},{label:"Убрать подпись к медиа",value:hideCaption,change:setHideCaption,disabled:!hasMedia}].map(o=><button key={o.label} type="button" role="switch" aria-checked={o.value} disabled={o.disabled} onClick={()=>o.change(!o.value)} className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-sm disabled:opacity-40"><span>{o.label}</span><span className={"relative h-5 w-9 shrink-0 rounded-full transition-colors "+(o.value?"bg-primary":"bg-muted-foreground/30")}><span className={"absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform "+(o.value?"translate-x-[18px]":"translate-x-0.5")}/></span></button>)}</div>
 <textarea rows={2} placeholder="Добавить комментарий (необязательно)" value={comment} onChange={e=>setComment(e.target.value)} maxLength={4000} className="mt-3 w-full resize-none rounded-xl border border-border bg-background p-3 text-sm outline-none focus:border-primary"/>
 </div><footer className="shrink-0 border-t border-border bg-background p-3 sm:p-4"><div className="mb-2 truncate text-xs text-muted-foreground">{selected?"Получатель: "+selected.name:"Выберите получателя"}</div><button type="button" disabled={!selected||busy} onClick={()=>void submit()} className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary font-medium text-primary-foreground disabled:opacity-45"><Send className="h-4 w-4"/>{busy?"Отправляем…":"Отправить"}</button></footer>
 </section></div>,document.body);
}
type CatalogReaction={key:string;name:string;search:string};
let standardCatalog:Promise<CatalogReaction[]>|null=null;
function getStandardReactions(){
 if(!standardCatalog)standardCatalog=fetch("/emoji/twemoji/reactions.json").then(r=>{if(!r.ok)throw Error("Каталог реакций недоступен");return r.json() as Promise<CatalogReaction[]>;}).catch(e=>{standardCatalog=null;throw e;});
 return standardCatalog;
}
function ReactionLibrary({scope,chatId,userId,quick,recent,favorites,onCustomize,onPick,onClose}:{scope:Scope;chatId:number;userId?:number;quick:string[];recent:string[];favorites:string[];onCustomize:(which:"quick"|"favorites",key:string)=>void;onPick:(key:string)=>void;onClose:()=>void}){
 const [custom,setCustom]=useState<CustomReaction[]>([]),[standard,setStandard]=useState<CatalogReaction[]>([]),[search,setSearch]=useState(""),[manage,setManage]=useState(false),[name,setName]=useState(""),[pack,setPack]=useState("Мои реакции"),[visibility,setVisibility]=useState("private"),[file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[limit,setLimit]=useState(180),[error,setError]=useState("");
 const reload=()=>chatAction<CustomReaction[]>("reaction-library?scope="+scope+"&chatId="+chatId).then(setCustom).catch(e=>toast.error(e.message));
 const load=()=>{setError("");void getStandardReactions().then(setStandard).catch(e=>setError(e.message));void reload();};
 useEffect(load,[scope,chatId]);
 useEffect(()=>{setLimit(180);},[search]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==="Escape")onClose();};document.addEventListener("keydown",key);return()=>document.removeEventListener("keydown",key);},[onClose]);
 const upload=async()=>{if(!file||!name.trim()||busy)return;if(file.size>256*1024)return toast.error("Максимум 256 КБ");setBusy(true);try{const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onerror=reject;reader.onload=()=>resolve(String(reader.result).split(",")[1]);reader.readAsDataURL(file);});await chatAction("reaction-library","POST",{name,pack,visibility,groupId:scope==="group"?chatId:null,mime:file.type,data});setName("");setFile(null);await reload();toast.success("Реакция добавлена");setManage(false);}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}};
 const customRows=custom.map(c=>({key:"c:"+c.id,name:c.name,search:(c.name+" "+c.pack_name).toLowerCase()}));
 const byKey=new Map([...standard,...customRows].map(row=>[row.key,row]));
 const ordered=[...new Set([...recent,...quick,...favorites,...customRows.map(r=>r.key),...standard.map(r=>r.key)])].filter(k=>!k.startsWith("c:")||byKey.has(k)).map(k=>byKey.get(k)||{key:k,name:k,search:k});
 const query=search.trim().toLowerCase(),results=ordered.filter(r=>!query||r.key.includes(query)||r.search.includes(query));
 return createPortal(<div className="fixed inset-0 z-[2147483010] flex items-center justify-center bg-black/50 p-2" onClick={onClose}><section role="dialog" aria-modal="true" aria-label="Реакции" className="flex h-[min(460px,calc(100dvh-16px))] w-full max-w-[390px] flex-col overflow-hidden rounded-2xl border border-border bg-background text-foreground shadow-2xl" onClick={e=>e.stopPropagation()}>
 <header className="flex shrink-0 items-center gap-2 px-4 py-3"><h2 className="flex-1 font-semibold">Реакции</h2><button type="button" aria-label="Настроить реакции" title="Настроить реакции" onClick={()=>setManage(v=>!v)} className="rounded-lg p-2 text-muted-foreground hover:bg-muted"><Settings2 className="h-4 w-4"/></button><button type="button" aria-label="Закрыть" onClick={onClose} className="rounded-lg p-2 hover:bg-muted"><X className="h-4 w-4"/></button></header>
 {!manage?<><div className="relative mx-3 mb-2 shrink-0"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground"/><input autoFocus aria-label="Поиск реакций" placeholder="Поиск реакций" value={search} onChange={e=>setSearch(e.target.value)} className="h-10 w-full rounded-xl border border-border bg-muted/40 pl-9 pr-3 text-sm outline-none focus:border-primary"/></div><div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3" onScroll={e=>{const el=e.currentTarget;if(el.scrollHeight-el.scrollTop-el.clientHeight<150)setLimit(n=>Math.min(results.length,n+180));}}>{error&&<button onClick={load} className="mb-2 text-xs text-destructive">{error}. Повторить</button>}{!results.length?<p className="p-3 text-sm text-muted-foreground">Ничего не найдено</p>:<div className="grid grid-cols-6 gap-1 sm:grid-cols-7">{results.slice(0,limit).map(r=><button type="button" key={r.key} title={r.name} aria-label={r.name} className="grid aspect-square min-w-0 place-items-center rounded-lg hover:bg-muted focus-visible:bg-muted" onClick={()=>{onPick(r.key);onClose();}}><ReactionIcon value={r.key} name={r.name} large/></button>)}</div>}{results.length>limit&&<button type="button" className="mt-2 w-full rounded-lg p-2 text-xs text-muted-foreground hover:bg-muted" onClick={()=>setLimit(n=>n+180)}>Показать ещё</button>}</div></>:<div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3"><button onClick={()=>setManage(false)} className="text-sm text-primary">← К реакциям</button><div className="space-y-2 rounded-xl border border-border p-3"><h3 className="text-sm font-medium">Добавить свою реакцию</h3><input value={name} onChange={e=>setName(e.target.value)} placeholder="Название" maxLength={60} className="w-full rounded-lg border border-border bg-background p-2"/><input value={pack} onChange={e=>setPack(e.target.value)} placeholder="Набор" maxLength={80} className="w-full rounded-lg border border-border bg-background p-2"/><select value={visibility} onChange={e=>setVisibility(e.target.value)} className="w-full rounded-lg border border-border bg-background p-2"><option value="private">Моя библиотека</option><option value="public">Общая библиотека</option>{scope==="group"&&<option value="group">Эта группа</option>}</select><input type="file" accept="image/png,image/webp,image/gif" onChange={e=>setFile(e.target.files?.[0]||null)} className="max-w-full text-xs"/><p className="text-xs text-muted-foreground">PNG, WebP, GIF до 256 КБ.</p><button disabled={!file||!name.trim()||busy} className="w-full rounded-lg bg-primary p-2 text-primary-foreground disabled:opacity-50" onClick={()=>void upload()}>Добавить</button></div><div className="space-y-1">{custom.filter(c=>Number(c.owner_id)===Number(userId)).map(c=><div key={c.id} className="flex items-center gap-2 rounded-lg border border-border p-2"><ReactionIcon value={"c:"+c.id} name={c.name}/><span className="min-w-0 flex-1 truncate text-sm">{c.name}</span><button aria-label="Удалить реакцию" onClick={async()=>{if(await confirmDialog("Удалить реакцию из библиотеки?")){try{await chatAction("reaction-library/"+c.id,"DELETE");await reload();}catch(e){toast.error((e as Error).message);}}}}><Trash2 className="h-4 w-4"/></button></div>)}</div><p className="text-xs font-medium text-muted-foreground">Быстрые реакции и избранное</p><div className="grid grid-cols-5 gap-1">{ordered.slice(0,60).map(r=><div key={r.key} className="flex flex-col items-center rounded-lg border border-border p-1"><ReactionIcon value={r.key}/><div className="flex gap-2"><button title="Быстрая реакция" aria-pressed={quick.includes(r.key)} onClick={()=>onCustomize("quick",r.key)} className={quick.includes(r.key)?"text-primary":"text-muted-foreground"}><Check className="h-3.5 w-3.5"/></button><button title="Избранное" aria-pressed={favorites.includes(r.key)} onClick={()=>onCustomize("favorites",r.key)} className={favorites.includes(r.key)?"text-primary":"text-muted-foreground"}><Star className="h-3.5 w-3.5"/></button></div></div>)}</div></div>}
 </section></div>,document.body);
}
export function useChatActions(scope:Scope,chatId:number,messages:Msg[],currentUserId:number|undefined,onMessages:(rows:Msg[])=>void){
 const [reactions,setReactions]=useState<Record<number,Reaction[]>>({});
 const [menu,setMenu]=useState<Menu|null>(null),[picker,setPicker]=useState<Msg|null>(null),[forward,setForward]=useState<Msg[]|null>(null),[selection,setSelection]=useState<number[]>([]),[edit,setEdit]=useState<Msg|null>(null),[editText,setEditText]=useState("");
 const [quick,setQuick]=useState(()=>readKeys("sb-reaction-quick",defaultQuick)),[recent,setRecent]=useState(()=>readKeys("sb-reaction-recent",[])),[favorites,setFavorites]=useState(()=>readKeys("sb-reaction-favorites",[]));
 const touch=useRef<{x:number;y:number;t:number}|null>(null),chatRef=useRef(chatId);chatRef.current=chatId;
 const ids=messages.filter(m=>!m.is_deleted).map(m=>m.id).join(",");
 const refresh=async(list:number[])=>{if(!chatId||!list.length)return;try{const data=await chatAction<Record<number,Reaction[]>>("reactions/list","POST",{scope,chatId,messageIds:list.slice(0,200)});if(chatRef.current!==chatId)return;setReactions(old=>{const next={...old};for(const id of list)next[id]=data[id]||[];return next;});}catch{}};
 useEffect(()=>{setReactions({});setMenu(null);setPicker(null);setForward(null);setSelection([]);setEdit(null);},[chatId]);
 useEffect(()=>{if(!chatId)return;const all=ids.split(",").filter(Boolean).map(Number);const load=()=>{for(let i=0;i<all.length;i+=200)void refresh(all.slice(i,i+200));};load();const event=(e:Event)=>{const d=(e as CustomEvent).detail;if(d.scope===scope&&Number(d.chatId)===chatId)void refresh([Number(d.messageId)]);};const timer=window.setInterval(load,15000);window.addEventListener("sb-chat-reactions",event);return()=>{clearInterval(timer);window.removeEventListener("sb-chat-reactions",event);};},[chatId,ids,scope]);
 const react=async(m:Msg,key:string)=>{try{const active=!(reactions[m.id]||[]).find(x=>x.key===key)?.mine;const data=await chatAction<Record<number,Reaction[]>>("reactions/set","POST",{scope,chatId,messageId:m.id,key,active});if(chatRef.current!==chatId)return;setReactions(old=>({...old,[m.id]:data[m.id]||[]}));setRecent(old=>{const next=[key,...old.filter(x=>x!==key)].slice(0,24);localStorage.setItem("sb-reaction-recent",JSON.stringify(next));return next;});setMenu(null);}catch(e){toast.error((e as Error).message);}};
 const show=(m:Msg,x:number,y:number)=>{if(!m.is_deleted)setMenu({message:m,x,y});};
 const toggle=(id:number)=>setSelection(old=>old.includes(id)?old.filter(x=>x!==id):old.length<50?[...old,id]:old);
 const gestures=(m:Msg,onReply:()=>void)=>({
  tabIndex:0,
  onKeyDown:(e:React.KeyboardEvent<HTMLDivElement>)=>{if(e.target!==e.currentTarget)return;if(e.key==="ContextMenu"||(e.shiftKey&&e.key==="F10")){e.preventDefault();const b=e.currentTarget.getBoundingClientRect();show(m,b.right,b.top);}},
  onContextMenu:(e:MouseEvent)=>{const target=e.target as Element;if(!target.closest("[data-voice-message]")&&target.closest("a,button,input,textarea,video,audio"))return;e.preventDefault();show(m,e.clientX,e.clientY);},
  onTouchStart:(e:TouchEvent)=>{if(e.touches.length!==1||(e.target as HTMLElement).closest("a,button,input,textarea,video,audio")){touch.current=null;return;}const t=e.touches[0];touch.current={x:t.clientX,y:t.clientY,t:Date.now()};},
  onTouchCancel:()=>{touch.current=null;},
  onTouchEnd:(e:TouchEvent)=>{const a=touch.current,t=e.changedTouches[0];touch.current=null;if(!a||!t)return;const dx=t.clientX-a.x,dy=t.clientY-a.y;if(Math.abs(dx)>55&&Math.abs(dy)<30)onReply();else if(Date.now()-a.t>550&&Math.abs(dx)<12&&Math.abs(dy)<12)show(m,t.clientX,t.clientY);}
 });
 const beginEdit=(m:Msg)=>{setEdit(m);setEditText(m.message||"");setMenu(null);};
 const saveEdit=async()=>{if(!edit)return;try{const row=await chatAction<Msg>("edit","POST",{scope,chatId,messageId:edit.id,message:editText});if(chatRef.current===chatId)onMessages([row]);setEdit(null);}catch(e){toast.error((e as Error).message);}};
 const persist=(which:"quick"|"favorites",key:string)=>{const current=which==="quick"?quick:favorites;const next=current.includes(key)?current.filter(x=>x!==key):[...current,key].slice(0,which==="quick"?6:60);(which==="quick"?setQuick:setFavorites)(next);localStorage.setItem("sb-reaction-"+which,JSON.stringify(next));};
 const render=(opts:{onOriginal?:(id:number)=>void;canOriginal?:(id:number)=>boolean;showingOriginal?:(id:number)=>boolean;onReply:(id:number)=>void;onPin:(id:number)=>void;onDelete:(id:number)=>void})=><>
  {menu&&<ChatContextMenu menu={menu} onClose={()=>setMenu(null)}>
    <div className="flex flex-wrap gap-1 border-b border-border pb-2">{quick.map(k=><button key={k} className="rounded-lg p-1.5 hover:bg-accent" onClick={()=>void react(menu.message,k)}><ReactionIcon value={k}/></button>)}</div>
    {([{label:"Добавить реакцию",Icon:SmilePlus,action:()=>setPicker(menu.message)},{label:"Ответить",Icon:Reply,action:()=>opts.onReply(menu.message.id)},{label:"Переслать",Icon:Forward,action:()=>setForward([menu.message])},{label:"Скачать голосовое сообщение",Icon:Download,action:()=>void downloadVoice(menu.message),hide:!voiceDownload(menu.message)},{label:"Редактировать",Icon:Pencil,action:()=>beginEdit(menu.message),hide:Number(menu.message.user_id)!==Number(currentUserId)||Boolean(menu.message.sticker_id)},{label:opts.showingOriginal?.(menu.message.id)?"Показать перевод":"Показать оригинал",Icon:Copy,action:()=>opts.onOriginal?.(menu.message.id),hide:!opts.canOriginal?.(menu.message.id)},{label:"Копировать текст",Icon:Copy,action:()=>void navigator.clipboard.writeText(menu.message.message||""),hide:!menu.message.message},{label:"Закрепить / открепить",Icon:Pin,action:()=>opts.onPin(menu.message.id)},{label:"Выбрать сообщения",Icon:CheckSquare,action:()=>toggle(menu.message.id)},{label:"Удалить",Icon:Trash2,action:()=>opts.onDelete(menu.message.id),hide:Number(menu.message.user_id)!==Number(currentUserId)}]).filter(x=>!x.hide).map(({label,Icon,action})=><button key={label} type="button" className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-accent" onClick={()=>{action();setMenu(null);}}><Icon className="h-4 w-4"/>{label}</button>)}
  </ChatContextMenu>}

  {picker&&<ReactionLibrary scope={scope} chatId={chatId} userId={currentUserId} quick={quick} recent={recent} favorites={favorites} onCustomize={persist} onPick={k=>void react(picker,k)} onClose={()=>setPicker(null)}/>}
  {forward&&<ForwardDialog scope={scope} chatId={chatId} messages={forward} onClose={()=>setForward(null)} onSent={(dst,rows)=>{if(dst.scope===scope&&Number(dst.id)===chatId)onMessages(rows);setForward(null);setSelection([]);toast.success("Сообщения отправлены");}}/>}
  {edit&&<Modal title="Редактирование сообщения" onClose={()=>setEdit(null)}><textarea autoFocus value={editText} onChange={e=>setEditText(e.target.value)} className="min-h-24 w-full rounded-lg border border-border bg-background p-3 text-base"/><button className="mt-3 rounded-lg bg-primary px-4 py-2 text-primary-foreground" onClick={()=>void saveEdit()}>Сохранить</button></Modal>}
 </>;
 const bar=(m:Msg)=>{const entries=reactions[m.id]||[];return entries.length>0?<div className="mt-2 flex flex-wrap gap-1">{entries.map(v=><button key={v.key} title={v.users.join(", ")} aria-label={(v.name||v.key)+": "+v.count} className={"flex items-center gap-1 rounded-lg border px-1.5 py-1 text-xs "+(v.mine?"border-violet-400 bg-violet-500/20":"border-current/20 bg-black/5 dark:bg-white/10")} onClick={()=>void react(m,v.key)}><ReactionIcon value={v.key} name={v.name}/>{v.count}</button>)}<button title="Добавить реакцию" className="rounded-lg p-1" onClick={()=>setPicker(m)}><SmilePlus className="h-4 w-4"/></button></div>:null;};
 return {gestures,render,bar,selection,toggle,clearSelection:()=>setSelection([]),forwardSelected:()=>setForward(messages.filter(m=>selection.includes(m.id)&&!m.is_deleted)),menuButton:(m:Msg)=><button type="button" title="Действия с сообщением" className="rounded p-1 opacity-70 hover:opacity-100" onClick={e=>{e.stopPropagation();const b=e.currentTarget.getBoundingClientRect();show(m,b.right,b.bottom);}}><MoreHorizontal className="h-5 w-5"/></button>};
}

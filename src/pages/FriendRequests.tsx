// GITUS_COMMUNITY_ACTIONS_V1
import { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { UserPlus, UserCheck, UserX, Search, Inbox, RefreshCw, Clock, User } from "lucide-react";
import { jwtDecode } from "jwt-decode";
import { apiUrl, assetUrl, getWsUrl } from "@/lib/settings";

type Direction="incoming"|"outgoing";
type Request={user_id:number;friend_id:number;user_name:string;friend_name:string;user_tag?:string|null;avatar?:string|null};
const PAGE_SIZE=12;
const requestName=(r:Request)=>r.user_name||r.friend_name||"Пользователь";
export const filterFriendRequests=(items:Request[],query:string)=>{const q=query.trim().toLowerCase().replace(/^@/,"");return items.filter(r=>!q||requestName(r).toLowerCase().includes(q)||(r.user_tag||"").toLowerCase().includes(q));};
export default function FriendRequests(){
 const [incoming,setIncoming]=useState<Request[]>([]),[outgoing,setOutgoing]=useState<Request[]>([]),[tab,setTab]=useState<Direction>("incoming"),[search,setSearch]=useState(""),[page,setPage]=useState(1),[loading,setLoading]=useState(true),[error,setError]=useState(""),[busy,setBusy]=useState<string|null>(null);
 const {toast}=useToast(),navigate=useNavigate();
 const latest=useRef(0),working=useRef(false);
 const load=useCallback(async(showLoading=false)=>{
  const version=++latest.current,token=localStorage.getItem("token");
  if(showLoading)setLoading(true);
  try{
   if(!token)throw Error("Войдите в аккаунт.");
   const results=await Promise.all(["/friend-requests","/friend-requests/outgoing"].map(async path=>{
    const response=await fetch(apiUrl(path),{headers:{Authorization:"Bearer "+token},cache:"no-store"});
    const data=await response.json().catch(()=>null);
    if(!response.ok||!Array.isArray(data))throw Error(data?.message||"Не удалось загрузить заявки.");
    return data as Request[];
   }));
   if(version===latest.current){setIncoming(results[0]);setOutgoing(results[1]);setError("");}
  }catch(e){if(version===latest.current)setError(e instanceof Error?e.message:"Не удалось загрузить заявки.");}
  finally{if(version===latest.current)setLoading(false);}
 },[]);
 useEffect(()=>{void load(true);return()=>{latest.current++;};},[load]);
 useEffect(()=>{
  const token=localStorage.getItem("token");if(!token)return;
  let uid:number;try{uid=Number(jwtDecode<{id:number}>(token).id);}catch{return;}
  const socket=new WebSocket(getWsUrl());
  socket.onopen=()=>{socket.send(JSON.stringify({type:"AUTH",token}));void load();};
  socket.onmessage=event=>{try{const n=JSON.parse(event.data),d=n.data||{};if(["FRIEND_REQUEST_CREATED","FRIENDSHIP_CHANGED"].includes(n.type)&&(Number(d.recipientId)===uid||[...(d.targetIds||[]),...(d.recipientIds||[])].map(Number).includes(uid)))void load();}catch{}};
  const refresh=()=>{void load();};
  window.addEventListener("focus",refresh);window.addEventListener("itbird-friendship-changed",refresh);
  return()=>{socket.close();window.removeEventListener("focus",refresh);window.removeEventListener("itbird-friendship-changed",refresh);};
 },[load]);
 const action=async(kind:"accept"|"reject"|"cancel",other:number)=>{
  if(working.current)return;
  const token=localStorage.getItem("token");if(!token)return;
  working.current=true;setBusy(kind+":"+other);
  try{
   const response=await fetch(apiUrl("/friend-requests/"+kind+"/"+other),{method:kind==="cancel"?"DELETE":"PATCH",headers:{Authorization:"Bearer "+token}});
   const data=await response.json().catch(()=>null);
   if(!response.ok)throw Error(data?.message||"Не удалось обработать заявку.");
   latest.current++;
   if(kind==="cancel")setOutgoing(old=>old.filter(r=>Number(r.friend_id)!==other));else setIncoming(old=>old.filter(r=>Number(r.user_id)!==other));
   toast({title:data.message||"Готово"});await load();
  }catch(e){toast({title:"Ошибка",description:e instanceof Error?e.message:"Не удалось обработать заявку.",variant:"destructive"});await load();}
  finally{working.current=false;setBusy(null);}
 };
 const items=filterFriendRequests(tab==="incoming"?incoming:outgoing,search);
 const pageCount=Math.max(1,Math.ceil(items.length/PAGE_SIZE)),current=Math.min(page,pageCount);
 useEffect(()=>{if(page!==current)setPage(current);},[page,current]);
 return <main className="mx-auto w-full min-w-0 max-w-5xl space-y-4 p-3 sm:p-5">
  <header className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="flex items-center gap-2 text-xl font-semibold sm:text-2xl"><UserPlus className="h-6 w-6"/>Заявки в друзья</h1><p className="mt-1 text-sm text-muted-foreground">Управляйте входящими и отправленными заявками</p></div><Button size="sm" variant="outline" className="gap-2" onClick={()=>void load(true)} disabled={loading||!!busy}><RefreshCw className={"h-4 w-4 "+(loading?"animate-spin":"")}/>Обновить</Button></header>
  <div className="flex flex-col gap-3 sm:flex-row"><Tabs value={tab} onValueChange={v=>{setTab(v as Direction);setPage(1);}}><TabsList className="w-full sm:w-auto"><TabsTrigger value="incoming">Входящие ({incoming.length})</TabsTrigger><TabsTrigger value="outgoing">Исходящие ({outgoing.length})</TabsTrigger></TabsList></Tabs><div className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"/><Input type="search" aria-label="Поиск заявок" placeholder="Поиск по имени или @username..." className="pl-9" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/></div></div>
  {loading?<div className="p-8 text-center text-sm text-muted-foreground">Загрузка заявок…</div>:error?<div role="alert" className="rounded-xl border border-border p-5 text-sm text-destructive">{error}</div>:items.length===0?<div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border p-8 text-center"><Inbox className="h-8 w-8 text-muted-foreground"/><p className="font-medium">Заявки не найдены</p><p className="text-sm text-muted-foreground">{search.trim()?"Измените поисковый запрос.":tab==="incoming"?"У вас нет новых входящих заявок.":"Нет заявок, ожидающих принятия."}</p></div>:<>
   <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{items.slice((current-1)*PAGE_SIZE,current*PAGE_SIZE).map(r=>{
    const other=Number(tab==="incoming"?r.user_id:r.friend_id),name=requestName(r);
    return <article key={tab+":"+other} className="min-w-0 overflow-hidden rounded-xl border border-border/80 bg-card transition-colors hover:border-primary/30"><div className="flex flex-col items-center gap-2 p-4 text-center"><Avatar className="h-14 w-14 border border-border"><AvatarImage src={r.avatar?assetUrl(r.avatar):undefined} alt="" className="object-cover"/><AvatarFallback className="bg-primary/15 text-lg font-semibold text-primary">{name.charAt(0).toUpperCase()}</AvatarFallback></Avatar><button type="button" className="max-w-full break-all font-semibold hover:text-primary hover:underline" onClick={()=>navigate("/users-profiles/"+encodeURIComponent(name))}>{name}</button>{r.user_tag&&<span className="max-w-full break-all text-xs text-muted-foreground">@{r.user_tag}</span>}<p className="flex items-center gap-1 text-xs text-muted-foreground"><Clock className="h-3 w-3"/>{tab==="incoming"?"Входящая заявка":"Ожидает принятия"}</p></div><div className="grid gap-2 border-t border-border/60 p-3"><Button size="sm" variant="ghost" className="gap-2" onClick={()=>navigate("/users-profiles/"+encodeURIComponent(name))}><User className="h-4 w-4"/>Профиль</Button>{tab==="incoming"?<div className="grid grid-cols-2 gap-2"><Button size="sm" className="gap-1" disabled={!!busy} onClick={()=>void action("accept",other)}><UserCheck className="h-4 w-4"/>Принять</Button><Button size="sm" variant="outline" className="gap-1" disabled={!!busy} onClick={()=>void action("reject",other)}><UserX className="h-4 w-4"/>Отклонить</Button></div>:<Button size="sm" variant="outline" className="gap-2" disabled={!!busy} onClick={()=>void action("cancel",other)}><UserX className="h-4 w-4"/>Отменить заявку</Button>}</div></article>;
   })}</div>
   {pageCount>1&&<nav aria-label="Страницы заявок" className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{(current-1)*PAGE_SIZE+1}–{Math.min(current*PAGE_SIZE,items.length)} из {items.length}</span><div className="flex items-center gap-2"><Button size="sm" variant="outline" disabled={current===1} onClick={()=>setPage(current-1)}>Назад</Button><span className="text-xs">{current} / {pageCount}</span><Button size="sm" variant="outline" disabled={current===pageCount} onClick={()=>setPage(current+1)}>Вперёд</Button></div></nav>}
  </>}
 </main>;
}

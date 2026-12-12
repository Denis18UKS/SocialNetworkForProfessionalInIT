import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import CPartyRoomVoice from "@/components/CPartyRoomVoice";
import { rememberCPartyReturn } from "@/lib/cparty-guest-return";
const api="http://localhost:5000";
type State={room_name:string;owner_username:string;episode_id:number|null;media_version?:string;stream_ticket:string;effective_position:number;playback_state:"playing"|"paused";chat_enabled:boolean;voice_enabled:boolean};
type Message={id:number;username:string;message:string;created_at:string};
function GuestViewer({roomId,token,name,onExit}:{roomId:string;token:string;name:string;onExit:()=>void}){
 const base=api+"/cinema/rooms/"+roomId;
 const authorization="Guest "+token;
 const [room,setRoom]=useState<State|null>(null),[error,setError]=useState(""),[messages,setMessages]=useState<Message[]>([]),[text,setText]=useState(""),[chatError,setChatError]=useState(""),[autoplay,setAutoplay]=useState(false),[sending,setSending]=useState(false);
 const video=useRef<HTMLVideoElement>(null),last=useRef(0),latest=useRef<State|null>(null),requestPending=useRef(false);
 const apply=(s:State)=>{const v=video.current;if(!v||v.readyState<1)return;try{const pos=Math.max(0,Number(s.effective_position)||0);const target=Number.isFinite(v.duration)?Math.min(pos,v.duration):pos;if(Math.abs(v.currentTime-target)>1.25)v.currentTime=target;if(s.playback_state==="playing"&&v.paused)void v.play().then(()=>setAutoplay(false)).catch(()=>setAutoplay(true));if(s.playback_state==="paused"&&!v.paused)v.pause();}catch{}};
 useEffect(()=>{
  let active=true;const c=new AbortController();
  const poll=async()=>{if(requestPending.current)return;requestPending.current=true;try{const r=await fetch(base+"/guest-state",{headers:{Authorization:authorization},signal:c.signal,cache:"no-store"});if(!active)return;if([401,403,404].includes(r.status)){setError("Комната завершена или гостевой доступ закрыт.");setRoom(null);c.abort();return;}if(!r.ok)return;const s=await r.json() as State;if(!active)return;const changed=latest.current?.media_version!==s.media_version;latest.current=s;setRoom(s);if(!changed)apply(s);}catch{}finally{requestPending.current=false;}};
  void poll();const timer=window.setInterval(()=>void poll(),1000);return()=>{active=false;c.abort();window.clearInterval(timer);requestPending.current=false;};
 },[base,authorization]);
 useEffect(()=>{
  if(!room?.chat_enabled){setMessages([]);last.current=0;return;}
  let active=true,busy=false;const c=new AbortController();
  const poll=async()=>{if(busy)return;busy=true;try{const r=await fetch(base+"/guest-messages?after="+last.current,{headers:{Authorization:authorization},signal:c.signal,cache:"no-store"});if(!r.ok||!active)return;const list=await r.json() as Message[];if(!active||!Array.isArray(list)||!list.length)return;last.current=Math.max(last.current,...list.map(m=>Number(m.id)));setMessages(old=>[...old,...list.filter(m=>!old.some(x=>x.id===m.id))].slice(-300));}catch{}finally{busy=false;}};
  void poll();const timer=window.setInterval(()=>void poll(),1500);return()=>{active=false;c.abort();window.clearInterval(timer);};
 },[base,authorization,room?.chat_enabled]);
 const send=async()=>{if(!text.trim()||sending)return;setSending(true);setChatError("");try{const r=await fetch(base+"/guest-messages",{method:"POST",headers:{Authorization:authorization,"Content-Type":"application/json"},body:JSON.stringify({message:text.trim()})});if(!r.ok){const d=await r.json();throw Error(d.message||"Не удалось отправить сообщение");}setText("");}catch(e){setChatError(e instanceof Error?e.message:String(e));}finally{setSending(false);}};
 if(error)return <section className="mx-auto max-w-md rounded-xl border p-6 text-center"><p role="alert">{error}</p><Button className="mt-4" onClick={onExit}>Выйти</Button></section>;
 if(!room)return <p className="p-8 text-center text-muted-foreground">Подключаемся к комнате…</p>;
 const stream=api+"/cinema/stream/"+roomId+"?guest="+encodeURIComponent(room.stream_ticket)+"&media="+encodeURIComponent(room.media_version||"");
 return <section className="mx-auto max-w-[1500px] space-y-3">
  <header className="flex flex-wrap items-center justify-between gap-2"><div><h1 className="text-xl font-bold">{room.room_name}</h1><p className="text-xs text-muted-foreground">{name} (гость) · Ведущий: {room.owner_username}</p></div><Button variant="outline" onClick={onExit}>Выйти из комнаты</Button></header>
  <div className={"grid gap-3 "+(room.chat_enabled?"xl:grid-cols-[minmax(0,1fr)_360px]":"")}><div className="min-w-0 overflow-hidden rounded-xl border bg-black text-white"><video key={stream} ref={video} src={stream} playsInline preload="metadata" onLoadedMetadata={()=>latest.current&&apply(latest.current)} className="mx-auto max-h-[75dvh] min-h-[220px] w-full object-contain"/><div className="flex flex-wrap items-center gap-3 p-3 text-sm"><span>Плеером управляет ведущий</span>{autoplay&&<Button size="sm" onClick={()=>{if(latest.current?.playback_state==="playing")void video.current?.play().then(()=>setAutoplay(false)).catch(()=>{});}}>Начать просмотр</Button>}<label className="flex items-center gap-2">Громкость<input aria-label="Громкость" type="range" min="0" max="1" step=".05" defaultValue="1" onChange={e=>{if(video.current)video.current.volume=Number(e.target.value);}}/></label><Button size="sm" variant="secondary" onClick={()=>void video.current?.requestFullscreen?.()}>На весь экран</Button></div></div>
  {room.chat_enabled&&<div className="flex min-h-[300px] max-h-[76dvh] flex-col rounded-xl border bg-card"><h2 className="border-b p-3 font-semibold">Чат комнаты</h2><div className="flex-1 overflow-y-auto p-3 space-y-2">{messages.map(m=><div key={m.id} className="rounded-lg bg-muted p-2 text-sm"><div className="text-xs text-primary">{m.username}</div><div className="break-all">{m.message}</div></div>)}</div><form className="flex gap-2 border-t p-2" onSubmit={e=>{e.preventDefault();void send();}}><Input value={text} onChange={e=>setText(e.target.value)} maxLength={2000} placeholder="Сообщение…"/><Button type="submit" disabled={!text.trim()||sending}>Отправить</Button></form>{chatError&&<p role="alert" className="p-2 text-xs text-destructive">{chatError}</p>}</div>}</div>
  <CPartyRoomVoice roomId={roomId} authorization={authorization} guest enabled={room.voice_enabled}/>
 </section>;
}
export default function CPartyGuestEntry(){
 const {roomId=""}=useParams(),[params]=useSearchParams(),navigate=useNavigate();
 const invite=params.get("invite")||"",base=api+"/cinema/rooms/"+roomId;
 const [info,setInfo]=useState<{roomName:string;allowGuests:boolean}|null>(null),[name,setName]=useState(""),[session,setSession]=useState<{token:string;name:string}|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 useEffect(()=>{const c=new AbortController();setInfo(null);setSession(null);setError("");if(!/^\d+$/.test(roomId)||! /^[a-f0-9]{64}$/.test(invite))return;fetch(base+"/guest-info?invite="+encodeURIComponent(invite),{signal:c.signal,cache:"no-store"}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.message);if(!c.signal.aborted)setInfo(d);}).catch(e=>{if(!c.signal.aborted)setError(e.message||"Не удалось открыть приглашение");});return()=>c.abort();},[base,invite,roomId]);
 const auth=(target:"/login"|"/register")=>{rememberCPartyReturn(roomId,invite);navigate(target);};
 const device=()=>{const key="socialbird:cparty-guest-device";try{const old=localStorage.getItem(key);if(old&&/^[a-f0-9]{64}$/.test(old))return old;const next=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,"0")).join("");localStorage.setItem(key,next);return next;}catch{return Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,"0")).join("");}};
 const join=async()=>{if(!info?.allowGuests||!name.trim()||busy)return;setBusy(true);setError("");try{const r=await fetch(base+"/guest-join",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:name.trim(),invite,device:device()})});const d=await r.json();if(!r.ok)throw Error(d.message||"Гостевой вход недоступен");setSession(d);}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
 if(session)return <GuestViewer roomId={roomId} token={session.token} name={session.name} onExit={()=>{void fetch(base+"/guest-leave",{method:"POST",headers:{Authorization:"Guest "+session.token}}).catch(()=>{});setSession(null);navigate("/");}}/>;
 return <section className="mx-auto max-w-md space-y-4 rounded-2xl border bg-card p-6 text-center shadow-lg"><h1 className="text-2xl font-bold">C-Party</h1><p className="text-muted-foreground">{info?.roomName||"Совместный просмотр"}</p>
  {info?.allowGuests?<form className="space-y-2" onSubmit={e=>{e.preventDefault();void join();}}><Input value={name} onChange={e=>setName(e.target.value)} placeholder="Ваше имя" maxLength={50} required/><Button className="w-full" disabled={busy||!name.trim()} type="submit">Войти как гость</Button></form>:<p className="text-sm text-muted-foreground">{info?"Владелец разрешил вход только зарегистрированным пользователям.":invite?"Проверяем приглашение…":"Для гостевого входа нужна ссылка-приглашение."}</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <Button className="w-full" variant="outline" onClick={()=>auth("/register")}>Зарегистрироваться</Button><Button className="w-full" variant="ghost" onClick={()=>auth("/login")}>Войти в аккаунт</Button>
 </section>;
}

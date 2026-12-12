import { useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track } from "livekit-client";
import { Button } from "@/components/ui/button";
const api="http://localhost:5000";
export default function CPartyRoomVoice({roomId,authorization,invite="",guest=false,enabled=true}:{roomId:string;authorization:string;invite?:string;guest?:boolean;enabled?:boolean}){
 const ref=useRef<Room|null>(null),host=useRef<HTMLDivElement>(null),generation=useRef(0);
 const [connected,setConnected]=useState(false),[busy,setBusy]=useState(false),[mic,setMic]=useState(false),[error,setError]=useState("");
 const leave=()=>{generation.current++;const room=ref.current;ref.current=null;void room?.disconnect();host.current?.replaceChildren();setConnected(false);setBusy(false);setMic(false);};
 useEffect(()=>()=>{generation.current++;void ref.current?.disconnect();ref.current=null;host.current?.replaceChildren();},[roomId,authorization]);
 useEffect(()=>{if(!enabled)leave();},[enabled]);
 const join=async()=>{
  if(!enabled||busy||ref.current)return;
  const attempt=++generation.current;setBusy(true);setError("");
  const room=new Room();ref.current=room;
  room.on(RoomEvent.TrackSubscribed,(track)=>{if(track.kind===Track.Kind.Audio&&ref.current===room)host.current?.appendChild(track.attach());});
  room.on(RoomEvent.TrackUnsubscribed,track=>{track.detach().forEach(e=>e.remove());});
  room.on(RoomEvent.Disconnected,()=>{if(ref.current===room){ref.current=null;host.current?.replaceChildren();setConnected(false);setMic(false);setBusy(false);}});
  try{
   const r=await fetch(api+"/cinema/rooms/"+roomId+(guest?"/guest-voice":"/member-voice"),{method:"POST",headers:{Authorization:authorization,"Content-Type":"application/json"},body:JSON.stringify({invite})});
   const data=await r.json();if(!r.ok)throw Error(data.message||"Не удалось войти в голосовой чат");
   if(attempt!==generation.current)return;
   await room.connect(data.serverUrl,data.token);
   if(attempt!==generation.current){await room.disconnect();return;}
   setConnected(true);
   await room.startAudio().catch(()=>{});
  }catch(e){if(attempt===generation.current){setError(e instanceof Error?e.message:String(e));leave();}}
  finally{if(attempt===generation.current)setBusy(false);}
 };
 const toggle=async()=>{try{const room=ref.current;if(!room)return;await room.localParticipant.setMicrophoneEnabled(!mic);setMic(!mic);}catch{setError("Нет доступа к микрофону.");}};
 if(!enabled)return null;
 return <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3"><span className="text-sm font-medium">Голосовой чат C-Party</span>{connected?<><Button size="sm" variant="outline" onClick={()=>void toggle()}>{mic?"Выключить микрофон":"Включить микрофон"}</Button><Button size="sm" variant="outline" onClick={()=>void ref.current?.startAudio()}>Включить звук</Button><Button size="sm" variant="destructive" onClick={leave}>Выйти из звонка</Button></>:<Button size="sm" disabled={busy} onClick={()=>void join()}>{busy?"Подключение…":"Подключиться к голосовому чату"}</Button>}{error&&<span role="alert" className="text-sm text-destructive">{error}</span>}<div ref={host} className="hidden"/></div>;
}

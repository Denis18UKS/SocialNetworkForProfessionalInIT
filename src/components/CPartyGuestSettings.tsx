import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
const api="http://localhost:5000";
type Settings={allowGuests:boolean;guestChat:boolean;guestVoice:boolean};
type Guest={id:string;display_name:string;last_seen:string;blocked:number};
export function CPartyGuestOptions({value,onChange}:{value:Settings;onChange:(s:Settings)=>void}){
 return <div className="space-y-3 rounded-xl border p-3">
  <div className="flex items-center justify-between gap-3"><div><div className="text-sm font-medium">Разрешить гостевой доступ</div><p className="text-xs text-muted-foreground">Без регистрации, только по ссылке-приглашению.</p></div><Switch checked={value.allowGuests} onCheckedChange={allowGuests=>onChange({...value,allowGuests,guestChat:allowGuests&&value.guestChat,guestVoice:allowGuests&&value.guestVoice})}/></div>
  {value.allowGuests&&<><div className="flex items-center justify-between gap-2"><span className="text-sm">Чат для гостей</span><Switch checked={value.guestChat} onCheckedChange={guestChat=>onChange({...value,guestChat})}/></div><div className="flex items-center justify-between gap-2"><span className="text-sm">Голосовая связь для гостей</span><Switch checked={value.guestVoice} onCheckedChange={guestVoice=>onChange({...value,guestVoice})}/></div></>}
 </div>;
}
export default function CPartyGuestSettings({roomId,authorization}:{roomId:string;authorization:string}){
 const [value,setValue]=useState<Settings|null>(null),[guests,setGuests]=useState<Guest[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const base=api+"/cinema/rooms/"+roomId;
 const request=async(path:string,method="GET",body?:unknown)=>{const r=await fetch(base+path,{method,headers:{Authorization:authorization,"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});const d=await r.json();if(!r.ok)throw Error(d.message||"Не удалось сохранить настройки");return d;};
 const refresh=async(initial=false)=>{const d=await request("/guest-settings");if(initial)setValue({allowGuests:!!Number(d.allow_guests),guestChat:!!Number(d.guest_chat),guestVoice:!!Number(d.guest_voice)});setGuests(d.guests||[]);};
 useEffect(()=>{setValue(null);void refresh(true).catch(e=>setError(e.message));const timer=window.setInterval(()=>void refresh().catch(()=>{}),5000);return()=>window.clearInterval(timer);},[roomId,authorization]);
 const save=async(next:Settings)=>{if(busy)return;setBusy(true);setError("");try{const d=await request("/guest-settings","PATCH",next);setValue({allowGuests:!!Number(d.allow_guests),guestChat:!!Number(d.guest_chat),guestVoice:!!Number(d.guest_voice)});await refresh();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
 return <section className="space-y-2 rounded-xl border bg-card p-3"><h2 className="font-semibold">Гостевой доступ</h2>{value&&<fieldset disabled={busy}><CPartyGuestOptions value={value} onChange={next=>void save(next)}/></fieldset>}{guests.map(g=><div key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted p-2"><span className="text-sm break-all">{g.display_name} (гость){Number(g.blocked)?" · заблокирован":""}</span><div className="flex gap-1">{!Number(g.blocked)&&<Button variant="outline" size="sm" disabled={busy} onClick={async()=>{if(!window.confirm("Исключить гостя из сеанса?"))return;setBusy(true);try{await request("/guests/"+g.id,"DELETE");await refresh();}catch(e){setError(String(e));}finally{setBusy(false);}}}>Исключить</Button>}<Button variant="outline" size="sm" disabled={busy} onClick={async()=>{if(!Number(g.blocked)&&!window.confirm("Заблокировать гостевой вход из этого браузера?"))return;setBusy(true);try{await request("/guests/"+g.id+"/block","POST",{blocked:!Number(g.blocked)});await refresh();}catch(e){setError(String(e));}finally{setBusy(false);}}}>{Number(g.blocked)?"Разблокировать":"Заблокировать"}</Button></div></div>)}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}</section>;
}

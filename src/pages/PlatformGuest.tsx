import {confirmDialog,promptDialog,alertDialog} from "@/lib/dialogs";
// GITUS_SOCIAL_DIALOGS_V1
// GITUS_GUEST_PROFILE_FIX_V2
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/pages/AuthContext";
import { ITBirdRules } from "./Login";
import { apiUrl } from "@/lib/settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";

type Invite={label:string;expiresAt:number;sessionSeconds:number};
type Guest={needsRepair?:boolean;nickname:string;github?:string;expiresAt:number;limits:Record<string,number>};
const request=async(path:string,body?:unknown,auth=false)=>{
 const response=await fetch(apiUrl(path),{method:body===undefined?"GET":"POST",headers:{...(body===undefined?{}:{"Content-Type":"application/json"}),...(auth?{Authorization:"Bearer "+(localStorage.getItem("token")||"")}:{})},body:body===undefined?undefined:JSON.stringify(body),cache:"no-store",referrerPolicy:"no-referrer"});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw Object.assign(Error(data.message||"Не удалось выполнить запрос"),{status:response.status});
 return data;
};
const date=(v:number)=>new Date(v*1000).toLocaleString("ru-RU");
export default function PlatformGuestEntry(){
 const location=useLocation(),navigate=useNavigate(),{login,logout}=useAuth();
 const invite=location.hash.slice(1);
 const [info,setInfo]=useState<Invite|null>(null),[nickname,setNickname]=useState(""),[github,setGithub]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[accepted,setAccepted]=useState(false);
 const loggedIn=!!localStorage.getItem("token");
 useEffect(()=>{
  let active=true;setInfo(null);setError("");
  if(!/^[a-f0-9]{64}$/.test(invite)){setError("Нужна действительная ссылка администратора.");return;}
  request("/guest/invite/check",{token:invite}).then(d=>{if(active)setInfo(d);}).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;};
 },[invite]);
 const join=async()=>{
  if(!info||busy||loggedIn||!accepted)return;
  setBusy(true);setError("");
  try{
   const data=await request("/guest/activate",{token:invite,nickname:nickname.trim(),github:github.trim(),acceptRules:accepted});
   login(data.token,"guest");navigate("/profile",{replace:true});
  }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
 };
 return <Card className="mx-auto mt-8 max-w-md"><CardHeader><CardTitle>Приглашение в SocialBird</CardTitle><CardDescription>{info?.label||"Закрытый гостевой доступ"}</CardDescription></CardHeader><CardContent className="space-y-4">
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {loggedIn?<><p>Вы уже вошли в аккаунт. Чтобы воспользоваться приглашением, сначала выйдите.</p><Button variant="outline" onClick={()=>{logout();navigate("/invite#"+invite,{replace:true});}}>Выйти из аккаунта</Button><Button variant="ghost" onClick={()=>navigate("/profile")}>Открыть профиль</Button></>:info?<form className="space-y-3" onSubmit={e=>{e.preventDefault();void join();}}>
   <label className="block text-sm" htmlFor="guest-nick">Никнейм *</label><Input id="guest-nick" value={nickname} onChange={e=>setNickname(e.target.value)} minLength={2} maxLength={27} pattern="[A-Za-z0-9_]{2,27}" required autoComplete="nickname"/>
   <label className="block text-sm" htmlFor="guest-github">GitHub username (необязательно)</label><Input id="guest-github" value={github} onChange={e=>setGithub(e.target.value)} maxLength={39} autoComplete="off"/>
   <p className="text-xs text-muted-foreground">Публичные репозитории отображаются для ознакомления. Владение аккаунтом GitHub не подтверждается. Почта и пароль для входа не нужны.</p>
   <p className="text-sm">Ссылка действует до {date(info.expiresAt)}. Сессия — до {Math.floor(info.sessionSeconds/3600)} ч, не дольше срока ссылки.</p>
   <details className="rounded-lg border p-3 text-sm"><summary className="cursor-pointer">Правила использования SocialBird</summary><div className="mt-3"><ITBirdRules /></div></details><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)} required/>Я ознакомился с правилами и принимаю их</label>
   <Button className="w-full" disabled={busy||!accepted||nickname.trim().length<2} type="submit">{busy?"Подключение…":"Войти как гость"}</Button>
  </form>:!error?<p>Проверяем приглашение…</p>:null}
 </CardContent></Card>;
}
export function PlatformGuestGuard(){
 const {role,logout}=useAuth();
 const navigate=useNavigate();
 useEffect(()=>{
  if(role!=="guest")return;
  let disposed=false,running=false;
  const check=async()=>{
   if(disposed||running)return;running=true;
   try{const data=await request("/guest/me",undefined,true);if(data.needsRepair&&window.location.pathname!=="/guest/account")navigate("/guest/account",{replace:true});}catch(e){if(!disposed&&[401,403].includes((e as {status?:number}).status||0)){logout();window.location.replace("/login");}}finally{running=false;}
  };
  void check();const timer=window.setInterval(()=>void check(),10000);
  const onStorage=(e:StorageEvent)=>{if(e.key==="token"&&!e.newValue)window.location.replace("/login");};
  window.addEventListener("storage",onStorage);window.addEventListener("focus",check);
  return()=>{disposed=true;clearInterval(timer);window.removeEventListener("storage",onStorage);window.removeEventListener("focus",check);};
 },[role,navigate]);
 return null;
}
export function PlatformGuestAccount(){
 const {role,logout,login}=useAuth();
 const [repairNick,setRepairNick]=useState(""),[repairGithub,setRepairGithub]=useState("");
 const [guest,setGuest]=useState<Guest|null>(null),[error,setError]=useState(""),[username,setUsername]=useState(""),[email,setEmail]=useState(""),[password,setPassword]=useState(""),[challenge,setChallenge]=useState(""),[code,setCode]=useState(""),[busy,setBusy]=useState(false);
 useEffect(()=>{if(role==="guest")request("/guest/me",undefined,true).then(d=>{setGuest(d);setUsername(d.nickname);setRepairNick(d.nickname);setRepairGithub(d.github||"");}).catch(e=>setError(e.message));},[role]);
 const submit=async()=>{
  if(busy)return;setBusy(true);setError("");
  try{
   if(challenge){await request("/guest/upgrade/confirm",{challenge,code},true);setPassword("");logout();window.location.replace("/login");}
   else{const d=await request("/guest/upgrade/start",{username,email,password},true);setPassword("");setChallenge(d.challenge);}
  }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
 };
 if(role!=="guest")return <Card className="mx-auto max-w-md"><CardContent className="p-6">Этот раздел доступен временным гостям.</CardContent></Card>;
 return <Card className="mx-auto max-w-lg"><CardHeader><CardTitle>Гостевая сессия</CardTitle><CardDescription>{guest?"Доступ до "+date(guest.expiresAt):"Временный доступ"}</CardDescription></CardHeader><CardContent className="space-y-4">
  {guest&&<div className="rounded-lg border p-3 text-sm text-muted-foreground">20 сообщений в минуту, 150 в сутки; 5 заявок в друзья и 5 публикаций в сутки; 5 исходящих звонков в час. Файлы до 5 МиБ на запрос, до 20 МиБ в сутки.</div>}
  {guest?.needsRepair&&<form className="space-y-2 rounded-lg border p-3" onSubmit={async e=>{e.preventDefault();setError("");setBusy(true);try{const d=await request("/guest/repair",{nickname:repairNick,github:repairGithub},true);login(d.token,"guest");window.location.replace("/profile");}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}}><p>Имя или GitHub уже заняты либо ник не соответствует формату. Выберите другие данные. Переписки сохранятся.</p><Input value={repairNick} onChange={e=>setRepairNick(e.target.value)} minLength={2} maxLength={27} pattern="[A-Za-z0-9_]{2,27}" required/><Input value={repairGithub} onChange={e=>setRepairGithub(e.target.value)} placeholder="GitHub (необязательно)"/><Button disabled={busy} type="submit">Исправить данные</Button></form>}
  <h2 className="font-semibold">Создать постоянный аккаунт</h2><p className="text-sm text-muted-foreground">После подтверждения почты сохранятся ID профиля, переписки и контакты. Публичный GitHub-профиль можно привязать позже в настройках.</p>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <form className="space-y-3" onSubmit={e=>{e.preventDefault();void submit();}}>
   {challenge?<><label htmlFor="guest-code">Код из письма</label><Input id="guest-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,"").slice(0,6))} required pattern="[0-9]{6}"/><Button type="submit" disabled={busy||code.length!==6}>Подтвердить аккаунт</Button><Button type="button" variant="ghost" onClick={()=>{setChallenge("");setCode("");}}>Изменить данные</Button></>:<><label htmlFor="upgrade-name">Имя пользователя</label><Input id="upgrade-name" value={username} onChange={e=>setUsername(e.target.value)} minLength={2} maxLength={64} required/><label htmlFor="upgrade-email">Электронная почта</label><Input id="upgrade-email" type="email" value={email} onChange={e=>setEmail(e.target.value)} required/><label htmlFor="upgrade-password">Пароль</label><Input id="upgrade-password" type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)} minLength={8} maxLength={72} required/><Button type="submit" disabled={busy}>Получить код подтверждения</Button></>}
  </form>
  <Button variant="outline" onClick={async()=>{if(await confirmDialog("Завершить гостевую сессию? Повторный вход потребует нового приглашения.")){logout();window.location.replace("/login");}}}>Завершить гостевую сессию</Button>
 </CardContent></Card>;
}

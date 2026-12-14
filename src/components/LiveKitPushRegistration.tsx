import { useEffect,useRef,useState } from "react";
import { useAuth } from "@/pages/AuthContext";
import { apiUrl } from "@/lib/settings";
import { isNativeAndroidApp } from "@/lib/screen-share";
import { Button } from "@/components/ui/button";
const raw=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(s.length/4)*4,"=")),c=>c.charCodeAt(0));
export default function LiveKitPushRegistration(){
 const {isAuthenticated}=useAuth();
 const previous=useRef<string|null>(null);
 const [prompt,setPrompt]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const eligible=typeof window!=="undefined"&&!isNativeAndroidApp()&&"Notification" in window&&"serviceWorker" in navigator&&"PushManager" in window;
 const network=async(path:string,options:RequestInit,stage:string)=>{
  try{return await fetch(apiUrl(path),{...options,signal:AbortSignal.timeout(15000)});}
  catch{throw Error(stage+": нет связи с API. Проверьте подключение и повторите.");}
 };
 const subscribe=async(token:string)=>{
  const response=await network("/livekit/push/public-key",{cache:"no-store"},"Получение ключа уведомлений");
  if(!response.ok)throw Error("Сервис звонков недоступен (HTTP "+response.status+").");
  const {publicKey}=await response.json();if(!publicKey)throw Error("Нет ключа Web Push.");
  const reg=await navigator.serviceWorker.register("/sw.js",{scope:"/"});
  await navigator.serviceWorker.ready;
  let sub=await reg.pushManager.getSubscription();
  const key=raw(publicKey);
  if(sub&&sub.options.applicationServerKey&&Array.from(new Uint8Array(sub.options.applicationServerKey)).join(",")!==Array.from(key).join(",")){await sub.unsubscribe();sub=null;}
  if(!sub){try{sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});}catch{throw Error("Браузер не смог подключиться к push-сервису. Проверьте разрешения и сетевое подключение.");}}
  if(localStorage.getItem("token")!==token){await sub.unsubscribe();return;}
  const result=await network("/livekit/push/subscribe",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({subscription:sub.toJSON()})},"Сохранение подписки");
  if(!result.ok)throw Error("Не удалось сохранить подписку (HTTP "+result.status+").");
  setPrompt(false);setError("");
 };
 useEffect(()=>{
  if(!eligible)return;
  const token=isAuthenticated?localStorage.getItem("token"):null;
  const old=previous.current;previous.current=token;
  if(!token){
   setPrompt(false);
   if(old)void (async()=>{try{const reg=await navigator.serviceWorker.getRegistration("/");const sub=await reg?.pushManager.getSubscription();if(sub){await fetch(apiUrl("/livekit/push/subscribe"),{method:"DELETE",headers:{Authorization:"Bearer "+old,"Content-Type":"application/json"},body:JSON.stringify({endpoint:sub.endpoint}),keepalive:true}).catch(()=>{});await sub.unsubscribe();}}catch{}})();
   return;
  }
  if(localStorage.getItem("role")==="guest")return;
  if(Notification.permission==="granted"){void subscribe(token).catch(e=>{setError(e.message);setPrompt(true);});}
  else if(Notification.permission==="default")setPrompt(true);
 },[eligible,isAuthenticated]);
 if(!eligible||!prompt||!isAuthenticated)return null;
 return <div className="fixed bottom-4 left-1/2 z-[80] w-[min(420px,calc(100vw-24px))] -translate-x-1/2 rounded-xl border bg-background p-4 shadow-xl">
  <div className="font-semibold">Входящие звонки вне сайта</div><p className="mt-1 text-xs text-muted-foreground">Разрешите системные уведомления браузера, чтобы не пропускать звонки при закрытой вкладке.</p>
  {error&&<p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
  <div className="mt-3 flex gap-2"><Button size="sm" disabled={busy} onClick={async()=>{setBusy(true);try{const token=localStorage.getItem("token");if(token&&await Notification.requestPermission()==="granted")await subscribe(token);else setPrompt(false);}catch(e){setError(e instanceof Error?e.message:"Не удалось подключить уведомления");}finally{setBusy(false);}}}>{busy?"Подключение…":Notification.permission==="granted"?"Повторить":"Разрешить"}</Button><Button size="sm" variant="ghost" onClick={()=>setPrompt(false)}>Позже</Button></div>
 </div>;
}

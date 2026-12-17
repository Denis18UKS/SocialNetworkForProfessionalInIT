import { useEffect,useRef,useState } from "react";
import { useAuth } from "@/pages/AuthContext";
import { apiUrl } from "@/lib/settings";
import { isNativeAndroidApp } from "@/lib/screen-share";
import { Button } from "@/components/ui/button";
const raw=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(s.length/4)*4,"=")),c=>c.charCodeAt(0));
export default function LiveKitPushRegistration(){
 const {isAuthenticated}=useAuth();
 const previous=useRef<string|null>(null);
 const prepared=useRef<{reg:ServiceWorkerRegistration;key:Uint8Array;sub:PushSubscription|null}|null>(null);
 const [prompt,setPrompt]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[installDismissed,setInstallDismissed]=useState(false);
 const appleMobile=typeof navigator!=="undefined"&&(/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1));
 const standalone=typeof window!=="undefined"&&(window.matchMedia("(display-mode: standalone)").matches||Boolean((navigator as Navigator & {standalone?:boolean}).standalone));
 const eligible=typeof window!=="undefined"&&!isNativeAndroidApp()&&"Notification" in window&&"serviceWorker" in navigator&&"PushManager" in window;
 const network=async(path:string,options:RequestInit,stage:string)=>{
  const controller=new AbortController();const timer=window.setTimeout(()=>controller.abort(),15000);
  try{return await fetch(apiUrl(path),{...options,signal:controller.signal});}
  catch{throw Error(stage+": нет связи с API. Проверьте подключение и повторите.");}
  finally{window.clearTimeout(timer);}
 };
 const prepare=async()=>{
  const response=await network("/livekit/push/public-key",{cache:"no-store"},"Получение ключа уведомлений");
  if(!response.ok)throw Error("Сервис звонков недоступен (HTTP "+response.status+").");
  const {publicKey}=await response.json();if(!publicKey)throw Error("Нет ключа Web Push.");
  const reg=await navigator.serviceWorker.register("/sw.js",{scope:"/"});
  await navigator.serviceWorker.ready;
  let sub=await reg.pushManager.getSubscription();
  const key=raw(publicKey);
  if(sub&&sub.options.applicationServerKey&&Array.from(new Uint8Array(sub.options.applicationServerKey)).join(",")!==Array.from(key).join(",")){await sub.unsubscribe();sub=null;}
  return {reg,key,sub};
 };
 const subscribe=async(token:string)=>{
  // On Safari a new subscription must begin directly in a user gesture.
  let p=prepared.current;
  if(!p){p=await prepare();prepared.current=p;if(appleMobile&&!p.sub){setPrompt(true);throw Error("Нажмите «Подключить» ещё раз, чтобы подтвердить подписку Safari.");}}
  let sub=p.sub;
  if(!sub){try{sub=await p.reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:p.key});p.sub=sub;}catch{throw Error("Браузер не смог подключиться к push-сервису. Проверьте разрешения и повторите.");}}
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
   setPrompt(false);prepared.current=null;
   if(old)void (async()=>{try{const reg=await navigator.serviceWorker.getRegistration("/");const sub=await reg?.pushManager.getSubscription();if(sub){await fetch(apiUrl("/livekit/push/subscribe"),{method:"DELETE",headers:{Authorization:"Bearer "+old,"Content-Type":"application/json"},body:JSON.stringify({endpoint:sub.endpoint}),keepalive:true}).catch(()=>{});await sub.unsubscribe();}}catch{}})();
   return;
  }
  if(Notification.permission==="denied")return;
  if(appleMobile){void prepare().then(p=>{if(localStorage.getItem("token")!==token)return;prepared.current=p;if(Notification.permission==="granted"&&p.sub)void subscribe(token).catch(e=>{setError(e.message);setPrompt(true);});else setPrompt(true);}).catch(e=>{setError(String(e?.message||e));setPrompt(true);});}
  else if(Notification.permission==="granted")void subscribe(token).catch(e=>{setError(e.message);setPrompt(true);});
  else if(Notification.permission==="default")setPrompt(true);
 },[eligible,isAuthenticated,appleMobile]);
 if(isAuthenticated&&appleMobile&&!standalone&&!installDismissed)return <div className="fixed bottom-4 left-1/2 z-[80] w-[min(420px,calc(100vw-24px))] -translate-x-1/2 rounded-xl border bg-background p-4 shadow-xl"><div className="font-semibold">SocialBird на iPhone и iPad</div><p className="mt-1 text-xs text-muted-foreground">Для фоновых звонков на iOS/iPadOS 16.4 и новее откройте сайт в Safari, нажмите «Поделиться» → «На экран Домой», запустите приложение с экрана Домой и разрешите уведомления. В открытом сайте можно принимать звонки без установки.</p><Button size="sm" variant="ghost" onClick={()=>setInstallDismissed(true)}>Понятно</Button></div>;
 if(!eligible||!prompt||!isAuthenticated)return null;
 return <div className="fixed bottom-4 left-1/2 z-[80] w-[min(420px,calc(100vw-24px))] -translate-x-1/2 rounded-xl border bg-background p-4 shadow-xl">
  <div className="font-semibold">Входящие звонки вне сайта</div><p className="mt-1 text-xs text-muted-foreground">Разрешите системные уведомления браузера, чтобы не пропускать звонки при закрытой вкладке.</p>
  {error&&<p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
  <div className="mt-3 flex gap-2"><Button size="sm" disabled={busy} onClick={async()=>{setBusy(true);try{const token=localStorage.getItem("token");if(!token)return;if(Notification.permission==="granted")await subscribe(token);else if(await Notification.requestPermission()==="granted"){if(appleMobile){setError("");setPrompt(true);}else await subscribe(token);}else setPrompt(false);}catch(e){setError(e instanceof Error?e.message:"Не удалось подключить уведомления");}finally{setBusy(false);}}}>{busy?"Подключение…":Notification.permission==="granted"?"Подключить":"Разрешить"}</Button><Button size="sm" variant="ghost" onClick={()=>setPrompt(false)}>Позже</Button></div>
 </div>;
}

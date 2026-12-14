import {useEffect,useState} from "react";
import {createPortal} from "react-dom";
type Request={message:string;defaultValue?:string;kind:"confirm"|"prompt"|"alert";resolve:(value:any)=>void};
export default function SocialDialogHost(){
 const [queue,setQueue]=useState<Request[]>([]),[value,setValue]=useState("");
 const request=queue[0];
 useEffect(()=>{const listener=(e:Event)=>setQueue(q=>[...q,(e as CustomEvent).detail]);window.addEventListener("sb-dialog",listener);return()=>window.removeEventListener("sb-dialog",listener);},[]);
 useEffect(()=>setValue(request?.defaultValue||""),[request]);
 const close=(ok:boolean)=>{if(!request)return;request.resolve(request.kind==="prompt"?(ok?value:null):ok);setQueue(q=>q.slice(1));};
 useEffect(()=>{if(!request)return;const key=(e:KeyboardEvent)=>{if(e.key==="Escape"){e.preventDefault();close(false);}};window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);},[request,value]);
 if(!request)return null;
 return createPortal(<div className="fixed inset-0 z-[2147483640] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm" onClick={()=>close(false)}><div role="dialog" aria-modal="true" className="w-full max-w-md rounded-2xl border border-border bg-background p-5 text-foreground shadow-2xl" onClick={e=>e.stopPropagation()}><h2 className="mb-3 text-lg font-semibold">{request.kind==="alert"?"SocialBird":"Подтверждение действия"}</h2><p className="whitespace-pre-wrap text-sm leading-relaxed">{request.message}</p>{request.kind==="prompt"&&<input autoFocus value={value} onChange={e=>setValue(e.target.value)} className="mt-4 w-full rounded-lg border border-border bg-background p-2" onKeyDown={e=>{if(e.key==="Enter")close(true);}}/>}<div className="mt-5 flex justify-end gap-2">{request.kind!=="alert"&&<button autoFocus={request.kind==="confirm"} className="rounded-lg border border-border px-4 py-2" onClick={()=>close(false)}>Отмена</button>}<button autoFocus={request.kind==="alert"} className="rounded-lg bg-[#6E59A5] px-4 py-2 text-white" onClick={()=>close(true)}>{request.kind==="alert"?"Понятно":"Подтвердить"}</button></div></div></div>,document.body);
}
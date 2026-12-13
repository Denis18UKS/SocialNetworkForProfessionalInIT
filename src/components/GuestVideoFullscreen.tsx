import { useEffect, useRef, useState, type ReactNode } from "react";
import { Maximize, Minimize, X } from "lucide-react";

type FullscreenElement = HTMLDivElement & { webkitRequestFullscreen?:()=>void|Promise<void> };
type FullscreenDocument = Document & { webkitFullscreenElement?:Element|null; webkitExitFullscreen?:()=>void|Promise<void> };
type MobileVideo = HTMLVideoElement & { webkitEnterFullscreen?:()=>void; webkitDisplayingFullscreen?:boolean; webkitExitFullscreen?:()=>void };

export default function GuestVideoFullscreen({children}:{children:ReactNode}){
 const host=useRef<FullscreenElement>(null);
 const trigger=useRef<HTMLButtonElement>(null);
 const [mode,setMode]=useState<"inline"|"native"|"expanded">("inline");
 const modeRef=useRef(mode);modeRef.current=mode;
 const getVideo=()=>host.current?.querySelector("video") as MobileVideo|null;
 const doc=()=>document as FullscreenDocument;
 const current=()=>document.fullscreenElement||doc().webkitFullscreenElement;
 const close=()=>{
  const el=host.current,v=getVideo();
  try{
   if(current()===el){if(document.exitFullscreen)void document.exitFullscreen().catch(()=>{});else void doc().webkitExitFullscreen?.();}
   else if(v?.webkitDisplayingFullscreen)v.webkitExitFullscreen?.();
  }catch{}
  setMode("inline");
  requestAnimationFrame(()=>trigger.current?.focus());
 };
 const open=async()=>{
  const el=host.current;if(!el)return;
  try{
   if(el.requestFullscreen){await el.requestFullscreen();if(document.fullscreenElement===el){setMode("native");return;}}
   else if(el.webkitRequestFullscreen){await el.webkitRequestFullscreen();setMode("native");return;}
  }catch{}
  // On mobile browsers lacking element fullscreen, keep the same video in an expanded overlay.
  if(host.current===el)setMode("expanded");
 };
 const toggle=()=>{if(modeRef.current==="inline")void open();else close();};
 useEffect(()=>{
  const onChange=()=>{if(current()===host.current)setMode("native");else if(modeRef.current==="native")setMode("inline");};
  const onKey=(e:KeyboardEvent)=>{if(e.key==="Escape"&&modeRef.current==="expanded"){e.preventDefault();close();}};
  document.addEventListener("fullscreenchange",onChange);document.addEventListener("webkitfullscreenchange",onChange);
  document.addEventListener("keydown",onKey);
  return()=>{document.removeEventListener("fullscreenchange",onChange);document.removeEventListener("webkitfullscreenchange",onChange);document.removeEventListener("keydown",onKey);};
 },[]);
 useEffect(()=>{
  if(mode!=="expanded")return;
  const previous=document.body.style.overflow;document.body.style.overflow="hidden";
  return()=>{document.body.style.overflow=previous;};
 },[mode]);
 const expanded=mode!=="inline";
 return <div className="relative min-w-0 bg-black">
  <div ref={host} role={mode==="expanded"?"dialog":undefined} aria-modal={mode==="expanded"?true:undefined} aria-label="Полноэкранный видеоплеер" className={(mode==="expanded"?"!fixed inset-0 z-[200] flex h-[100dvh] w-screen items-center justify-center ":mode==="native"?"flex h-full w-full items-center justify-center ":"relative ")+"group bg-black "+(expanded?"[&_video]:!max-h-none [&_video]:!h-full [&_video]:!w-full [&_video]:!object-contain":"")} onDoubleClick={e=>{if(e.target instanceof HTMLVideoElement)toggle();}}>
   {children}
   <button ref={trigger} type="button" aria-label={expanded?"Выйти из полноэкранного режима":"Открыть на весь экран"} title={expanded?"Выйти из полноэкранного режима":"На весь экран"} onClick={toggle} className={"absolute right-3 top-3 z-10 rounded-lg bg-black/75 p-2 text-white transition-opacity hover:bg-black focus-visible:ring-2 focus-visible:ring-white "+(expanded?"opacity-100":"opacity-100 sm:opacity-70 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100")}>{expanded?<Minimize size={20}/>:<Maximize size={20}/>}</button>
   {mode==="expanded"&&<button type="button" aria-label="Закрыть большой плеер" onClick={close} className="absolute left-3 top-3 rounded-lg bg-black/75 p-2 text-white"><X size={20}/></button>}
  </div>
 </div>;
}

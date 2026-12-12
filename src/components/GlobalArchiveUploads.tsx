import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { ChevronDown, ChevronUp, UploadCloud, CheckCircle2, X, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { archiveBytes, archiveProgress, getArchiveQueue } from "@/lib/archive-queue";
import { useAuth } from "@/pages/AuthContext";

function QueuePanel({token}:{token:string}){
 const queue=getArchiveQueue(token);
 const {jobs}=useSyncExternalStore(queue.subscribe,queue.getSnapshot,queue.getSnapshot);
 const [expanded,setExpanded]=useState(false);
 const navigate=useNavigate();
 const previous=useRef(new Map<string,string>());
 useEffect(()=>{
  for(const job of jobs){
   const old=previous.current.get(job.id);
   if(old&&old!==job.status&&job.status==="Готово")toast.success("Видео загружено",{description:job.name});
   if(old&&["Ожидает","Загрузка","Сохранение"].includes(old)&&!["Ожидает","Загрузка","Сохранение","Готово","Отменено"].includes(job.status))toast.error("Не удалось загрузить видео",{description:job.name+": "+job.status});
  }
  previous.current=new Map(jobs.map(j=>[j.id,j.status]));
 },[jobs]);
 if(!jobs.length)return null;
 const active=jobs.filter(j=>["Ожидает","Загрузка","Сохранение"].includes(j.status)).length;
 const ready=jobs.filter(j=>j.status==="Готово").length;
 const progress=archiveProgress(jobs);
 return createPortal(<aside aria-label="Фоновые загрузки видеоархива" className="fixed bottom-[calc(16px+env(safe-area-inset-bottom,0px))] right-3 z-[45] w-[min(360px,calc(100vw-24px))] rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl">
  <button type="button" className="flex w-full items-center gap-3 p-3 text-left" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>
   <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary"><UploadCloud size={20}/></div>
   <div className="min-w-0 flex-1"><div className="text-sm font-semibold">Загрузки видеоархива</div><div className="text-xs text-muted-foreground">{active? "В процессе: "+active : "Завершено: "+ready+" из "+jobs.length} · {progress}%</div></div>
   {expanded?<ChevronDown size={18}/>:<ChevronUp size={18}/>}
  </button>
  <div className="mx-3 mb-3 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Общий прогресс" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-primary transition-[width]" style={{width:progress+"%"}}/></div>
  {expanded&&<div className="border-t border-border p-3 space-y-3">
    <div className="max-h-[min(42vh,340px)] overflow-y-auto space-y-3 pr-1">{jobs.map(j=>{
     const working=["Ожидает","Загрузка","Сохранение"].includes(j.status);
     const speed=j.status==="Загрузка"&&j.progress>0&&j.progress<95?j.size*j.progress/95/Math.max(1,(Date.now()-j.start)/1000):0;
     return <div key={j.id} className="space-y-1.5"><div className="flex items-start gap-2"><div className="min-w-0 flex-1"><div title={j.name} className="truncate text-sm font-medium">{j.name}</div><div className="break-words text-xs text-muted-foreground">{j.status} · {j.progress}% · {archiveBytes(j.size)}{speed>0?" · "+archiveBytes(speed)+"/с · ~"+Math.ceil(j.size*(95-j.progress)/95/speed)+" с":""}</div></div>{j.status==="Готово"?<CheckCircle2 size={16} className="text-emerald-500"/>:queue.controllers.has(j.id)?<Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label={"Отменить "+j.name} onClick={()=>queue.cancel(j.id)}><X size={15}/></Button>:!working&&j.status!=="Отменено"?<AlertCircle size={16} className="text-destructive"/>:null}</div><div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={j.name} aria-valuenow={j.progress} aria-valuemin={0} aria-valuemax={100}><div className={"h-full rounded-full transition-[width] "+(j.status==="Готово"?"bg-emerald-500":"bg-primary")} style={{width:j.progress+"%"}}/></div></div>;
    })}</div>
    <div className="flex flex-wrap gap-1"><Button size="sm" variant="outline" onClick={()=>{navigate("/c-party?tab=archive");setExpanded(false);}}>Открыть архив</Button>{jobs.some(j=>!["Ожидает","Загрузка","Сохранение"].includes(j.status))&&<Button size="sm" variant="ghost" onClick={()=>queue.clearFinished()}>Очистить завершённые</Button>}</div>
  </div>}
 </aside>,document.body);
}
export default function GlobalArchiveUploads(){
 const {isAuthenticated}=useAuth();
 const location=useLocation();
 const [storedToken,setStoredToken]=useState(()=>localStorage.getItem("token")||"");
 useEffect(()=>{
  const refresh=()=>setStoredToken(localStorage.getItem("token")||"");
  refresh();window.addEventListener("storage",refresh);window.addEventListener("focus",refresh);
  return()=>{window.removeEventListener("storage",refresh);window.removeEventListener("focus",refresh);};
 },[isAuthenticated,location.key]);
 return isAuthenticated&&storedToken?<QueuePanel key={storedToken} token={storedToken}/>:null;
}

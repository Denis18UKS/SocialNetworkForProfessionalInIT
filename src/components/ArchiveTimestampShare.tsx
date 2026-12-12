import { useState } from "react";
import { Link2, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { formatArchiveTime, parseArchiveTime } from "@/lib/archive-share";

export default function ArchiveTimestampShare({title,initialTime,duration,onShare,onClose}:{title:string;initialTime:number;duration?:number;onShare:(time:number)=>boolean|Promise<boolean>;onClose:()=>void}){
 const [value,setValue]=useState(formatArchiveTime(initialTime));
 const [busy,setBusy]=useState(false);
 const parsed=parseArchiveTime(value);
 const invalid=parsed===undefined||(typeof duration==="number"&&Number.isFinite(duration)&&parsed>duration);
 return <Dialog open onOpenChange={open=>{if(!open)onClose();}}>
  <DialogContent className="max-w-[calc(100vw-32px)] sm:max-w-md rounded-2xl">
   <DialogHeader><DialogTitle className="flex items-center gap-2"><Clock className="h-5 w-5 text-primary"/>Поделиться с таймкодом</DialogTitle><DialogDescription className="break-all">{title}</DialogDescription></DialogHeader>
   <form className="space-y-4" onSubmit={async e=>{e.preventDefault();if(invalid||parsed===undefined||busy)return;setBusy(true);try{if(await onShare(parsed))onClose();}finally{setBusy(false);}}}>
    <div className="space-y-2"><label htmlFor="archive-share-timestamp" className="text-sm font-medium">Начать просмотр с</label><Input id="archive-share-timestamp" value={value} onChange={e=>setValue(e.target.value)} placeholder="01:25 или 01:02:30" autoFocus aria-invalid={invalid}/><p className="text-xs text-muted-foreground">Секунды, ММ:СС или ЧЧ:ММ:СС. {typeof duration==="number"&&Number.isFinite(duration)?"Длительность: "+formatArchiveTime(duration):""}</p>{invalid&&<p role="alert" className="text-xs text-destructive">Укажите корректное время в пределах видео.</p>}</div>
    <div className="flex gap-2"><Button type="button" variant="outline" onClick={()=>setValue(formatArchiveTime(initialTime))}>Текущий момент</Button><Button type="submit" className="flex-1 gap-2" disabled={invalid||busy}><Link2 size={16}/>Копировать ссылку</Button></div>
   </form>
  </DialogContent>
 </Dialog>;
}

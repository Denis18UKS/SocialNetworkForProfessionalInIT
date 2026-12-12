import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Archive, Check, ChevronRight, Film, Folder, FolderPlus, Globe, Link, Lock, MoreVertical, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { uploadArchiveVideo, videoMetadata } from "@/lib/archive-upload";

const api="http://localhost:5000";
type Mode="private"|"public"|"link"|"inherit";
type Item={id:string;name:string;visibility:Mode;share_token:string};
type FolderItem=Item & {parent_id:string|null};
type Video=Item & {folder_id:string|null;media_name:string;bytes:number;uploaded_at:string;recorded_at:string|null;mime:string;duration_seconds?:number;thumbnail?:string};
type Data={account:{owner:number;visibility:Mode;share_token:string};folders:FolderItem[];videos:Video[]};
type Job={id:string;name:string;size:number;progress:number;status:string;start:number};
const modeLabels:Record<Mode,string>={private:"Приватный",public:"Публичный",link:"По ссылке",inherit:"Как у папки / архива"};
const root="root";
async function request<T=any>(path:string,method="GET",body?:unknown,authToken=localStorage.getItem("token")||""):Promise<T>{
 const res=await fetch(api+"/cinema/archive"+path,{method,headers:{Authorization:"Bearer "+authToken,"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const data=await res.json().catch(()=>({}));if(!res.ok)throw Error(data.message||"Ошибка "+res.status);return data;
}
// GITUS_ARCHIVE_BACKGROUND_QUEUE_V1: this store survives React route unmounts.
// A separate queue per authentication session prevents cross-account disclosure.
type QueueSnapshot={jobs:Job[];revision:number};
type Task={file:File;id:string;folder:string|null;controller:AbortController};
const archiveQueues=new Map<string,ReturnType<typeof createArchiveQueue>>();
let pendingArchiveTasks=0;
function warnBeforeUnload(e:BeforeUnloadEvent){if(pendingArchiveTasks>0){e.preventDefault();e.returnValue="";}}
function trackPending(delta:number){
 pendingArchiveTasks+=delta;
 if(pendingArchiveTasks>0)window.addEventListener("beforeunload",warnBeforeUnload);
 else window.removeEventListener("beforeunload",warnBeforeUnload);
}
function createArchiveQueue(authToken:string){
 let snapshot:QueueSnapshot={jobs:[],revision:0};
 const listeners=new Set<()=>void>();
 const pending:Task[]=[];
 const controllers=new Map<string,AbortController>();
 let active=0;
 function publish(jobs:Job[],completed=false){
  snapshot={jobs,revision:snapshot.revision+(completed?1:0)};
  listeners.forEach(fn=>fn());
 }
 function update(id:string,patch:Partial<Job>,completed=false){
  publish(snapshot.jobs.map(j=>j.id===id?{...j,...patch}:j),completed);
 }
 async function processTask(task:Task){
  const {file,id,folder,controller}=task;
  try{
   if(controller.signal.aborted)throw Error("Отменено");
   update(id,{status:"Загрузка",start:Date.now()});
   const metadata=videoMetadata(file);
   const result=await uploadArchiveVideo({file,authToken,signal:controller.signal,onProgress:p=>update(id,{progress:Math.min(99,p)})});
   const info=await metadata;
   if(controller.signal.aborted)throw Error("Отменено");
   controllers.delete(id);
   update(id,{status:"Сохранение",progress:99});
   await request("/videos","POST",{mediaUrl:result.mediaUrl,name:file.name,folder_id:folder,recorded_at:new Date(file.lastModified).toISOString(),...info},authToken);
   update(id,{progress:100,status:"Готово"},true);
  }catch(e){update(id,{status:controller.signal.aborted?"Отменено":e instanceof Error?e.message:String(e)});}
  finally{controllers.delete(id);active--;trackPending(-1);pump();}
 }
 function pump(){
  while(active<2&&pending.length){
   const task=pending.shift()!;
   active++;
   void processTask(task);
  }
 }
 return {
  getSnapshot:()=>snapshot,
  subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};},
  controllers,
  enqueue(files:File[],folder:string|null){
   const tasks=files.map(file=>({file,id:crypto.randomUUID(),folder,controller:new AbortController()}));
   for(const task of tasks){controllers.set(task.id,task.controller);pending.push(task);}
   trackPending(tasks.length);
   publish([...snapshot.jobs,...tasks.map(({file,id})=>({id,name:file.name,size:file.size,progress:0,status:"Ожидает",start:Date.now()}))]);
   pump();
  },
  cancel(id:string){
   const index=pending.findIndex(task=>task.id===id);
   if(index!==-1){
    const [task]=pending.splice(index,1);
    task.controller.abort();controllers.delete(id);
    trackPending(-1);update(id,{status:"Отменено"});return;
   }
   controllers.get(id)?.abort();
  }
 };
}
function getArchiveQueue(authToken:string){
 let queue=archiveQueues.get(authToken);
 if(!queue){queue=createArchiveQueue(authToken);archiveQueues.set(authToken,queue);}
 return queue;
}

const dt=(s:string|null)=>s?new Date(s).toLocaleString("ru-RU"):"—";
const bytes=(n:number)=>n>=1073741824?(n/1073741824).toFixed(2)+" ГБ":(n/1048576).toFixed(1)+" МБ";
function Pick({value,onChange,options,label}:{value:string;onChange:(v:string)=>void;options:{value:string;label:string}[];label:string}){
 return <Select value={value} onValueChange={onChange}><SelectTrigger aria-label={label} className="rounded-xl"><SelectValue/></SelectTrigger><SelectContent className="rounded-xl">{options.map(o=><SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent></Select>;
}
export default function VideoArchive({onRoom}:{onRoom:(mediaUrl:string,name:string)=>void}){
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(""),[current,setCurrent]=useState<string|null>(null);
 const [query,setQuery]=useState(""),[sort,setSort]=useState("new"),[from,setFrom]=useState(""),[to,setTo]=useState(""),[dateType,setDateType]=useState("uploaded_at"),[privacy,setPrivacy]=useState("all");
 const [selected,setSelected]=useState<string[]>([]),[dest,setDest]=useState(root),[menu,setMenu]=useState(""),[playing,setPlaying]=useState<{video:Video;url:string}|null>(null);
 const [newFolder,setNewFolder]=useState(""),[busy,setBusy]=useState(false);
 const fileRef=useRef<HTMLInputElement>(null);
 const authToken=localStorage.getItem("token")||"";
 const queue=getArchiveQueue(authToken);
 const {jobs,revision}=useSyncExternalStore(queue.subscribe,queue.getSnapshot,queue.getSnapshot);
 const load=async()=>setData(await request<Data>(""));
 const run=async(fn:()=>Promise<unknown>)=>{try{setError("");await fn();await load();}catch(e){setError(e instanceof Error?e.message:String(e));}};
 useEffect(()=>{let mounted=true;request<Data>("","GET",undefined,authToken).then(value=>{if(mounted)setData(value);}).catch(e=>{if(mounted)setError(e.message);});return()=>{mounted=false;};},[authToken,revision]);
 const folders=data?.folders||[],videos=data?.videos||[];
 const folderPath=(id:string|null)=>{const a:FolderItem[]=[];const seen=new Set<string>();while(id&&!seen.has(id)){seen.add(id);const f=folders.find(x=>x.id===id);if(!f)break;a.unshift(f);id=f.parent_id;}return a;};
 const path=folderPath(current);
 const effective=(v:Video)=>v.visibility!=="inherit"?v.visibility:[...folderPath(v.folder_id)].reverse().find(x=>x.visibility!=="inherit")?.visibility||data?.account.visibility||"private";
 const shown=useMemo(()=>videos.filter(v=>{
  if(query.trim()){if(!v.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))return false;if(current&&!folderPath(v.folder_id).some(f=>f.id===current))return false;}else if(v.folder_id!==current)return false;
  const raw=dateType==="recorded_at"?v.recorded_at:v.uploaded_at;const d=raw?new Date(raw):null;
  const day=d&&Number.isFinite(+d)?[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-"):"";
  return (!from||day>=from)&&(!to||(day!==""&&day<=to))&&(privacy==="all"||effective(v)===privacy);
 }).sort((a,b)=>sort==="az"?a.name.localeCompare(b.name,"ru"):sort==="za"?b.name.localeCompare(a.name,"ru"):sort==="old"?String(a.uploaded_at).localeCompare(String(b.uploaded_at)):String(b.uploaded_at).localeCompare(String(a.uploaded_at))),[data,current,query,sort,from,to,dateType,privacy]);
 const showFolders=folders.filter(f=>query.trim()?f.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())&&(!current||folderPath(f.parent_id).some(x=>x.id===current)):f.parent_id===current);
 const go=(id:string|null)=>{setCurrent(id);setSelected([]);setMenu("");};
 const move=(ids:string[],folder:string|null)=>run(async()=>{await request("/move","POST",{ids,folder_id:folder});setSelected([]);setMenu("");});
 const upload=(files:FileList|File[],folder=current)=>{
  const items=Array.from(files).filter(f=>f.type.startsWith("video/")||/\.(mp4|webm|mov|mkv|avi|m4v|mpeg|mpg)$/i.test(f.name));
  if(!items.length){setError("Выберите видеофайлы");return;}
  if(!authToken){setError("Требуется авторизация");return;}
  queue.enqueue(items,folder);
 };
 const link=async(kind:string,id:string|number,key:string)=>{const item=kind==="video"?videos.find(v=>v.id===id):kind==="folder"?folders.find(f=>f.id===id):data?.account;const parent=kind==="video"?(item as Video|undefined)?.folder_id:kind==="folder"?(item as FolderItem|undefined)?.parent_id:null;const access=item?.visibility==="inherit"?[...folderPath(parent||null)].reverse().find(x=>x.visibility!=="inherit")||data?.account:item;if(!access||access.visibility==="private"){setError("Сначала разрешите публичный доступ или доступ по ссылке");return;}if(item?.visibility==="inherit"&&access.visibility==="link"){setError("Для отдельной ссылки установите режим «По ссылке» у самого видео или папки, чтобы не раскрывать ключ родительского архива.");return;}const url=api+"/cinema/archive/shared/"+kind+"/"+id+(access.visibility==="link"?"?key="+encodeURIComponent(access.share_token):"");try{await navigator.clipboard.writeText(url);}catch{window.prompt("Ссылка",url);}};
 const watch=async(v:Video,download=false)=>{try{const {ticket}=await request<{ticket:string}>("/video/"+v.id+"/ticket","POST");const url=api+"/cinema/archive/watch/"+v.id+"?ticket="+encodeURIComponent(ticket);if(download){const a=document.createElement("a");a.href=url+"&download=1";a.rel="noreferrer";a.click();}else setPlaying({video:v,url});}catch(e){setError(String(e));}};
 const settings=async(mode:string,rotate=false)=>run(()=>request("/settings","PATCH",{visibility:mode,rotate}));
 const patch=(kind:string,item:Item,body:unknown)=>run(()=>request("/"+kind+"/"+item.id,"PATCH",body));
 const drop=(e:React.DragEvent,folder:string|null)=>{e.preventDefault();e.stopPropagation();if(e.dataTransfer.files.length){void upload(e.dataTransfer.files,folder);return;}try{const ids=JSON.parse(e.dataTransfer.getData("application/x-socialbird-video"));if(Array.isArray(ids)&&ids.length)void move(ids,folder);}catch{}};
 const itemMenu=(kind:"video"|"folder",item:Item)=><div className="absolute right-2 top-10 z-30 w-64 rounded-xl border bg-popover text-popover-foreground p-2 shadow-xl space-y-1">
  <Button className="w-full justify-start" variant="ghost" onClick={()=>{const n=window.prompt("Новое название",item.name);if(n?.trim())void patch(kind,item,{name:n});setMenu("");}}>Переименовать</Button>
  <Pick label="Доступ" value={item.visibility} onChange={v=>void patch(kind,item,{visibility:v})} options={Object.entries(modeLabels).map(([value,label])=>({value,label}))}/>
  <Button variant="ghost" className="w-full justify-start" onClick={()=>void link(kind,item.id,item.share_token)}>Копировать ссылку</Button>
  {item.visibility==="link"&&<Button variant="ghost" className="w-full justify-start" onClick={()=>void patch(kind,item,{rotate:true})}>Отозвать старую ссылку</Button>}
  {kind==="video"&&<><Button variant="ghost" className="w-full justify-start" onClick={()=>{setSelected([item.id]);setMenu("");}}>Переместить в папку</Button><Button variant="ghost" className="w-full justify-start" onClick={()=>void watch(item as Video,true)}>Скачать оригинал</Button><Button variant="ghost" className="w-full justify-start" onClick={()=>onRoom("/cinema/media/"+(item as Video).media_name,item.name)}>Смотреть в C-Party</Button></>}
  <Button variant="ghost" className="w-full justify-start text-destructive" onClick={()=>{if(window.confirm("Удалить "+item.name+"?"))void run(()=>request("/"+kind+"/"+item.id,"DELETE"));setMenu("");}}>Удалить</Button>
 </div>;
 return <section className="space-y-4" onDragOver={e=>e.preventDefault()} onDrop={e=>drop(e,current)}>
  <div className="flex flex-wrap items-center gap-2"><Archive className="h-6 w-6"/><h2 className="text-xl font-semibold">Видеоархив</h2><div className="ml-auto flex flex-wrap gap-2"><Button onClick={()=>fileRef.current?.click()}><Upload className="mr-2 h-4 w-4"/>Загрузить видео</Button><input type="file" ref={fileRef} multiple accept="video/*,.mkv,.avi,.mov" className="hidden" onChange={e=>{if(e.target.files)void upload(e.target.files);e.target.value="";}}/></div></div>
  {error&&<div role="alert" className="rounded-xl border border-destructive/50 p-3 text-destructive">{error}<button className="float-right" onClick={()=>setError("")}><X size={16}/></button></div>}
  {data&&<div className="flex flex-wrap items-center gap-2 rounded-xl border p-3"><span>Доступ к архиву</span><div className="w-44"><Pick label="Доступ к архиву" value={data.account.visibility} onChange={v=>void settings(v)} options={Object.entries(modeLabels).filter(([v])=>v!=="inherit").map(([value,label])=>({value,label}))}/></div><Button variant="outline" onClick={()=>void link("archive",data.account.owner,data.account.share_token)}><Link size={16} className="mr-2"/>Ссылка</Button>{data.account.visibility==="link"&&<Button variant="ghost" onClick={()=>void settings(data.account.visibility,true)}>Отозвать ссылку</Button>}</div>}
  <div className="flex flex-wrap items-center gap-1"><Button variant="ghost" onClick={()=>go(null)} onDragOver={e=>e.preventDefault()} onDrop={e=>drop(e,null)}>Главная</Button>{path.map(f=><div key={f.id} className="flex items-center"><ChevronRight size={15}/><Button variant="ghost" onClick={()=>go(f.id)} onDragOver={e=>e.preventDefault()} onDrop={e=>drop(e,f.id)}>{f.name}</Button></div>)}</div>
  <div className="grid gap-2 md:grid-cols-3"><Input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Поиск видео и папок"/><Pick label="Сортировка" value={sort} onChange={setSort} options={[{value:"new",label:"Сначала новые"},{value:"old",label:"Сначала старые"},{value:"az",label:"А–Я"},{value:"za",label:"Я–А"}]}/><Pick label="Конфиденциальность" value={privacy} onChange={setPrivacy} options={[{value:"all",label:"Все видео"},{value:"private",label:"Приватные"},{value:"public",label:"Публичные"},{value:"link",label:"По ссылке"}]}/><Pick label="Тип даты" value={dateType} onChange={setDateType} options={[{value:"uploaded_at",label:"Дата загрузки"},{value:"recorded_at",label:"Дата изменения файла"}]}/><Input aria-label="Дата от" type="date" value={from} max={to||undefined} onChange={e=>setFrom(e.target.value)}/><Input aria-label="Дата до" type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)}/></div>
  <div className="flex gap-2"><Input value={newFolder} onChange={e=>setNewFolder(e.target.value)} placeholder="Название папки"/><Button disabled={!newFolder.trim()||busy} variant="outline" onClick={()=>{setBusy(true);void run(async()=>{await request("/folders","POST",{name:newFolder,parent_id:current});setNewFolder("");}).finally(()=>setBusy(false));}}><FolderPlus className="mr-2 h-4 w-4"/>Создать папку</Button></div>
  {jobs.length>0&&<div className="rounded-xl border p-3 space-y-2"><div className="flex justify-between"><strong>Загрузки</strong><span>{Math.round(jobs.reduce((s,j)=>s+j.progress*j.size,0)/Math.max(1,jobs.reduce((s,j)=>s+j.size,0)))}%</span></div>{jobs.map(j=><div key={j.id} className="space-y-1"><div className="flex items-center justify-between gap-2 text-sm"><span className="truncate">{j.name}</span><span>{j.status} · {j.progress}%{j.status==="Загрузка"&&j.progress>0&&j.progress<95? " · "+bytes(j.size*j.progress/95/Math.max(1,(Date.now()-j.start)/1000))+"/с · ~"+Math.ceil((Date.now()-j.start)/1000*(95-j.progress)/j.progress)+" с":""}</span>{queue.controllers.has(j.id)&&<Button size="sm" variant="ghost" onClick={()=>queue.cancel(j.id)}><X size={16}/></Button>}</div><div className="h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{width:j.progress+"%"}}/></div></div>)}</div>}
  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{showFolders.map(f=><div key={f.id} onDragOver={e=>e.preventDefault()} onDrop={e=>drop(e,f.id)} className="relative flex items-center gap-2 rounded-xl border p-3 hover:border-primary"><button className="flex flex-1 items-center gap-2 text-left min-w-0" onClick={()=>go(f.id)}><Folder className="text-amber-400 shrink-0"/><span className="truncate">{f.name}</span></button><Button variant="ghost" size="icon" aria-label="Действия папки" onClick={()=>setMenu(menu===f.id?"":f.id)}><MoreVertical size={18}/></Button>{menu===f.id&&itemMenu("folder",f)}</div>)}</div>
  <div className="flex flex-wrap items-center gap-2"><Button variant="outline" onClick={()=>setSelected(shown.every(v=>selected.includes(v.id))?[]:shown.map(v=>v.id))}>Выбрать все</Button><span className="text-sm text-muted-foreground">Выбрано: {selected.length} · Видео: {shown.length}</span>{selected.length>0&&<><div className="min-w-44"><Pick label="Куда переместить" value={dest} onChange={setDest} options={[{value:root,label:"Главная"},...folders.map(f=>({value:f.id,label:folderPath(f.id).map(x=>x.name).join(" / ")}))]}/></div><Button onClick={()=>void move(selected,dest===root?null:dest)}>Переместить</Button><Button variant="ghost" onClick={()=>setSelected([])}>Снять выбор</Button></>}</div>
  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{shown.map(v=><article key={v.id} draggable onDragStart={e=>{e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("application/x-socialbird-video",JSON.stringify(selected.includes(v.id)?selected:[v.id]));}} className={"relative rounded-xl border p-2 space-y-2 group "+(selected.includes(v.id)?"border-primary ring-1 ring-primary":"")}>
  <button className="aspect-video w-full rounded-lg bg-muted flex items-center justify-center" onClick={()=>void watch(v)}>{v.thumbnail?<img className="h-full w-full object-contain rounded-lg" src={v.thumbnail} alt=""/>:<Film className="h-10 w-10 text-muted-foreground"/>}{v.duration_seconds!=null&&<span className="absolute bottom-20 right-4 bg-black/80 text-white rounded px-1 text-xs">{Math.floor(v.duration_seconds/60)}:{String(v.duration_seconds%60).padStart(2,"0")}</span>}</button><button type="button" aria-label="Выбрать видео" aria-pressed={selected.includes(v.id)} className={"absolute left-4 top-4 h-6 w-6 rounded-full border flex items-center justify-center "+(selected.includes(v.id)?"bg-primary text-primary-foreground":"bg-background/90")} onClick={()=>setSelected(old=>old.includes(v.id)?old.filter(x=>x!==v.id):[...old,v.id])}>{selected.includes(v.id)&&<Check size={16}/>}</button>
  <Button variant="secondary" size="icon" aria-label="Действия видео" className="absolute top-2 right-3" onClick={()=>setMenu(menu===v.id?"":v.id)}><MoreVertical size={18}/></Button>{menu===v.id&&itemMenu("video",v)}
  <div className="px-1"><div title={v.name} className="font-medium truncate">{v.name}</div><div className="text-xs text-muted-foreground">{bytes(Number(v.bytes))} · {dt(v.uploaded_at)}</div><div className="flex items-center gap-1 text-xs text-muted-foreground">{effective(v)==="private"?<Lock size={13}/>:effective(v)==="public"?<Globe size={13}/>:<Link size={13}/>} {modeLabels[effective(v)]}</div></div>
  </article>)}</div>
  {!shown.length&&!showFolders.length&&<div className="rounded-xl border border-dashed p-10 text-center text-muted-foreground">Здесь пока нет видео. Перетащите файлы или загрузите их.</div>}
  {playing&&<div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={()=>setPlaying(null)}><div className="w-full max-w-5xl rounded-xl bg-background p-4" onClick={e=>e.stopPropagation()}><div className="flex justify-between items-center mb-3"><h3 className="font-semibold">{playing.video.name}</h3><Button variant="ghost" onClick={()=>setPlaying(null)}><X/></Button></div><video controls autoPlay playsInline src={playing.url} className="w-full max-h-[75vh] bg-black rounded-lg"/></div></div>}
 </section>;
}

import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Archive, Film, LockKeyhole, LogIn, UserPlus, Play, Download, Folder, ChevronRight, ArrowUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/pages/AuthContext";
import { archiveShareKey, archiveSharePath, rememberArchiveShare, archiveShareTime, formatArchiveTime } from "@/lib/archive-share";
const api="http://localhost:5000";
type Video={id:string;name:string;bytes:number;duration_seconds?:number;uploaded_at:string;folder_id:string|null};
type SharedFolder={id:string;name:string;parent_id:string|null};
type Shared={name:string;videos:Video[];folders?:SharedFolder[];root_folder_id?:string|null};
type Result={identity:string;data?:Shared;error?:string};

export default function SharedVideoArchive(){
 const {kind="",id=""}=useParams();
 const location=useLocation(),navigate=useNavigate();
 const {isAuthenticated}=useAuth();
 const key=archiveShareKey(location.hash,location.search);
 const startTime=kind==="video"?archiveShareTime(location.search,location.hash):undefined;
 const identity=kind+"/"+id+"/"+key;
 const [folderView,setFolderView]=useState<{identity:string;id:string|null}|null>(null);
 const [guest,setGuest]=useState("");
 const [result,setResult]=useState<Result|null>(null);
 const authenticated=isAuthenticated&&!!localStorage.getItem("token");
 const entered=authenticated||guest===identity;
 let path:string|null=null;
 try{path=archiveSharePath(kind,id,key,startTime);}catch{}
 useEffect(()=>{
  if(!path||!entered)return;
  const controller=new AbortController();
  const query=new URLSearchParams({format:"json"});if(key)query.set("key",key);
  fetch(api+"/cinema/archive/shared/"+encodeURIComponent(kind)+"/"+encodeURIComponent(id)+"?"+query,{signal:controller.signal,cache:"no-store",referrerPolicy:"no-referrer"})
  .then(async r=>{if(!r.ok)throw Error(r.status===404||r.status===403?"Ссылка недоступна, отозвана или видео стало приватным.":"Не удалось открыть ссылку. Попробуйте позже.");return await r.json() as Shared;})
  .then(data=>{if(!controller.signal.aborted)setResult({identity,data});})
  .catch(e=>{if(!controller.signal.aborted)setResult({identity,error:e.message||"Не удалось открыть видео"});});
  return()=>controller.abort();
 },[identity,entered,path,kind,id,key]);
 const auth=(target:"/login"|"/register")=>{if(path)rememberArchiveShare(path);navigate(target);};
 const shared=result?.identity===identity?result:null;
 const folders=shared?.data?.folders||[];
 const rootFolder=shared?.data?.root_folder_id??(kind==="folder"?id:null);
 const current=folderView?.identity===identity?folderView.id:rootFolder;
 const goFolder=(id:string|null)=>setFolderView({identity,id});
 const activeFolder=folders.find(f=>f.id===current);
 const visibleFolders=folders.filter(f=>(f.parent_id??null)===current);
 const visibleVideos=(shared?.data?.videos||[]).filter(v=>kind==="video"||(!shared?.data?.folders||(v.folder_id??null)===current));
 const breadcrumbs:SharedFolder[]=[];let cursor=activeFolder;const visited=new Set<string>();while(cursor&&!visited.has(cursor.id)){visited.add(cursor.id);breadcrumbs.unshift(cursor);cursor=folders.find(f=>f.id===cursor?.parent_id);}
 const seek=(video:HTMLVideoElement)=>{if(startTime===undefined||video.dataset.shareSeekApplied||video.readyState<1)return;try{video.currentTime=Number.isFinite(video.duration)?Math.min(startTime,video.duration):startTime;video.dataset.shareSeekApplied="1";}catch{}};
 const heading=kind==="video"?"Видеозапись":kind==="folder"?"Папка видеоархива":"Видеоархив";
 return <main className="mx-auto max-w-5xl space-y-5 px-2 py-4 sm:px-4">
  <header className="flex items-center justify-between gap-2"><Link to="/" className="flex items-center gap-2 font-semibold"><Archive className="h-5 w-5 text-primary"/>SocialBird <span className="text-muted-foreground text-sm">C-Party</span></Link>{entered&&!authenticated&&<span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">Гость</span>}</header>
  {!path?<div role="alert" className="rounded-2xl border p-8 text-center"><LockKeyhole className="mx-auto mb-3 text-muted-foreground"/>Некорректная ссылка.</div>:!entered?<section className="mx-auto max-w-md rounded-2xl border bg-card p-6 sm:p-8 text-center shadow-lg space-y-5">
   <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Film size={32}/></div>
   <div><h1 className="text-2xl font-semibold">{heading} SocialBird</h1><p className="mt-2 text-sm text-muted-foreground">Вам поделились ссылкой. Выберите, как продолжить.</p></div>
   <div className="grid gap-3"><Button className="w-full rounded-xl" onClick={()=>setGuest(identity)}><Play className="mr-2 h-4 w-4"/>Смотреть как гость</Button><Button variant="outline" className="w-full rounded-xl" onClick={()=>auth("/register")}><UserPlus className="mr-2 h-4 w-4"/>Зарегистрироваться</Button><Button variant="ghost" className="w-full rounded-xl" onClick={()=>auth("/login")}><LogIn className="mr-2 h-4 w-4"/>Войти в аккаунт</Button></div>
   <p className="text-xs text-muted-foreground">Гостевой доступ не требует аккаунта. Видны только материалы, которыми с вами поделились.</p>
  </section>:shared?.error?<div role="alert" className="rounded-2xl border p-8 text-center"><LockKeyhole className="mx-auto mb-3 text-muted-foreground"/>{shared.error}</div>:!shared?.data?<p role="status" className="py-12 text-center text-muted-foreground">Открываем видеоархив…</p>:<>
   <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold break-all">{shared.data.name}</h1>{!authenticated&&<Button variant="outline" onClick={()=>auth("/register")}>Создать аккаунт</Button>}</div>
   {kind!=="video"&&<><nav aria-label="Папки видеоархива" className="flex flex-wrap items-center gap-1"><Button variant="ghost" size="sm" onClick={()=>goFolder(rootFolder)}>{shared.data.name}</Button>{breadcrumbs.map(f=><div key={f.id} className="flex items-center gap-1"><ChevronRight size={14}/><Button variant="ghost" size="sm" onClick={()=>goFolder(f.id)}>{f.name}</Button></div>)}{activeFolder&&<Button variant="outline" size="sm" onClick={()=>goFolder(activeFolder.parent_id)}><ArrowUp size={14} className="mr-1"/>Назад</Button>}</nav><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{visibleFolders.map(f=><button type="button" key={f.id} onClick={()=>goFolder(f.id)} className="flex min-w-0 items-center gap-3 rounded-xl border bg-card p-4 text-left hover:border-primary"><Folder className="h-6 w-6 shrink-0 text-amber-400"/><span className="flex-1 break-all font-medium">{f.name}</span><ChevronRight size={16}/></button>)}</div></>}
   {startTime!==undefined&&<p className="text-sm text-muted-foreground">Начало просмотра с {formatArchiveTime(startTime)}</p>}
   <div className={kind==="video"?"mx-auto max-w-4xl":"grid gap-4 sm:grid-cols-2"}>{visibleVideos.map(v=>{
    const params=new URLSearchParams();if(key)params.set("key",key);
    const watch=api+"/cinema/archive/watch/"+encodeURIComponent(v.id)+(params.size?"?"+params:"");
    params.set("download","1");const download=api+"/cinema/archive/watch/"+encodeURIComponent(v.id)+"?"+params;
    return <article key={v.id} className="overflow-hidden rounded-2xl border bg-card"><video key={v.id+":"+String(startTime??"")} className="aspect-video w-full bg-black" controls playsInline preload={startTime===undefined?"none":"metadata"} src={watch} onLoadedMetadata={e=>seek(e.currentTarget)} onCanPlay={e=>seek(e.currentTarget)}/><div className="space-y-2 p-4"><h2 className="break-all font-medium">{v.name}</h2><p className="text-xs text-muted-foreground">{(Number(v.bytes)/1048576).toFixed(1)} МБ{v.duration_seconds!=null?" · "+Math.floor(v.duration_seconds/60)+":"+String(v.duration_seconds%60).padStart(2,"0"):""}</p><a href={download} rel="noreferrer" className="inline-flex items-center gap-2 text-sm text-primary hover:underline"><Download size={15}/>Скачать оригинал</a></div></article>;
   })}</div>
   {!visibleVideos.length&&!visibleFolders.length&&<p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">Нет доступных видеозаписей.</p>}
  </>}
 </main>;
}

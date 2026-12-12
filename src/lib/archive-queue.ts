import { uploadArchiveVideo, videoMetadata } from "@/lib/archive-upload";
const api="http://localhost:5000";
export type Job={id:string;name:string;size:number;progress:number;status:string;start:number};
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
  clearFinished(){publish(snapshot.jobs.filter(j=>controllers.has(j.id)||j.status==="Сохранение"));},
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
export function getArchiveQueue(authToken:string){
 let queue=archiveQueues.get(authToken);
 if(!queue){queue=createArchiveQueue(authToken);archiveQueues.set(authToken,queue);}
 return queue;
}

export const archiveBytes=(n:number)=>n>=1073741824?(n/1073741824).toFixed(2)+" ГБ":(n/1048576).toFixed(1)+" МБ";
export const archiveProgress=(jobs:Job[])=>Math.round(jobs.reduce((s,j)=>s+j.progress*j.size,0)/Math.max(1,jobs.reduce((s,j)=>s+j.size,0)));

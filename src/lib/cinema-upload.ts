// GITUS_CPARTY_S3_V2: custom room video, separate from the VideoArchive upload queue.
import { apiUrl } from "@/lib/settings";
type Result={mediaUrl:string;fileName:string;fileSize:number;mimeType:string;recompressed:boolean;storage:string};
type Session={uploadId:string;chunkSize:number;totalChunks:number;fileSize?:number;receivedChunks?:number[];direct?:boolean;result?:Result};
type Options={file:File;onProgress?:(percent:number)=>void;onTransfer?:(bytes:number,speed:number,eta:number)=>void};
const root="/cinema/cparty/uploads";
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
export const uploadCinemaVideo=async({file,onProgress,onTransfer}:Options):Promise<Result>=>{
 const token=localStorage.getItem("token");if(!token)throw Error("Требуется авторизация");
 const headers={Authorization:"Bearer "+token};
 const signature=await crypto.subtle.digest("SHA-256",await new Blob([token.split(".")[1]||"",file.name,String(file.size),String(file.lastModified),file.slice(0,65536),file.slice(Math.max(0,Math.floor(file.size/2)-32768),Math.floor(file.size/2)+32768),file.slice(Math.max(0,file.size-65536))]).arrayBuffer());
 const key="sb:cp:s3:"+Array.from(new Uint8Array(signature),v=>v.toString(16).padStart(2,"0")).join("");
 const get=async<T>(path:string,init:RequestInit={}):Promise<T>=>{
  if(localStorage.getItem("token")!==token)throw Error("Сессия входа изменилась.");
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),600000);
  try{const r=await fetch(apiUrl(path),{...init,headers:{...headers,...(init.headers||{})},signal:controller.signal,cache:"no-store"});
   const data=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(Error(data.message||"HTTP "+r.status),{status:r.status});return data as T;
  }finally{clearTimeout(timer);}
 };
 let session:Session|undefined;
 let saved:string|null=null;try{saved=localStorage.getItem(key);}catch{}
 if(saved){try{session=await get<Session>(root+"/"+encodeURIComponent(saved));if(session.result)return session.result;if(Number(session.fileSize)!==file.size)session=undefined;}catch(e){if((e as {status?:number}).status!==404)throw e;}}
 if(!session){session=await get<Session>(root,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({fileName:file.name,fileSize:file.size,mimeType:file.type||"application/octet-stream"})});try{localStorage.setItem(key,session.uploadId);}catch{}}
 const {uploadId,chunkSize,totalChunks}=session;
 if(!Number.isSafeInteger(chunkSize)||chunkSize<=0||totalChunks!==Math.ceil(file.size/chunkSize))throw Error("Некорректная сессия загрузки.");
 const received=new Set((session.receivedChunks||[]).filter(i=>Number.isSafeInteger(i)&&i>=0&&i<totalChunks)),size=(i:number)=>Math.min(chunkSize,file.size-i*chunkSize);
 const base=root+"/"+encodeURIComponent(uploadId);let done=[...received].reduce((n,i)=>n+size(i),0),next=0,stopped=false,direct=Boolean(session.direct);
 const initial=done,start=performance.now();
 const report=()=>{const speed=(done-initial)/Math.max(1,(performance.now()-start)/1000);onProgress?.(Math.min(98,Math.round(done/file.size*98)));onTransfer?.(done,speed,speed>0?(file.size-done)/speed:0);};report();
 async function put(i:number){
  const body=file.slice(i*chunkSize,(i+1)*chunkSize);
  if(direct){
   const signed=await get<{direct:boolean;url?:string}>(base+"/parts/"+i+"/url");
   if(signed.direct&&signed.url&&new URL(signed.url).protocol==="https:"){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),600000);
    try{const r=await fetch(signed.url,{method:"PUT",body,credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",signal:controller.signal});if(r.ok)return;}catch{}finally{clearTimeout(timer);}
   }
   direct=false;
  }
  // CORS or presigner unavailable: bounded memory transfer to the SAME S3 multipart upload, never disk.
  await get(base+"/chunks/"+i,{method:"PUT",headers:{"Content-Type":"application/octet-stream"},body});
 }
 async function worker(){try{while(!stopped){const i=next++;if(i>=totalChunks)return;if(received.has(i))continue;let last:unknown;
  for(let n=0;n<5;n++){try{await put(i);last=undefined;break;}catch(e){last=e;if([400,401,403,404,413,429].includes((e as {status?:number}).status||0))break;if(n<4)await wait(400*2**n);}}
  if(last)throw last;done+=size(i);report();
 }}catch(e){stopped=true;throw e;}}
 const outcomes=await Promise.allSettled(Array.from({length:Math.min(6,totalChunks)},()=>worker()));const failure=outcomes.find(x=>x.status==="rejected");if(failure?.status==="rejected")throw failure.reason;
 const result=await get<Result>(base+"/complete",{method:"POST"});
 if(!result.mediaUrl||result.storage!=="s3")throw Error("ООХ не подтвердило завершение загрузки.");
 onProgress?.(100);return result;
};
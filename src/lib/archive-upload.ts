const api="http://localhost:5000";
type Session={uploadId:string;chunkSize:number;totalChunks:number;fileSize?:number;received?:number[]};
type Result={mediaUrl:string;fileName:string;fileSize:number;mimeType:string};
type Options={file:File;signal:AbortSignal;onProgress:(p:number)=>void;authToken?:string};
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
export async function uploadArchiveVideo({file,signal,onProgress,authToken}:Options):Promise<Result>{
 const auth={Authorization:"Bearer "+(authToken??localStorage.getItem("token")??"")};
 const json={...auth,"Content-Type":"application/json"};
 const signature=new Uint8Array(await crypto.subtle.digest("SHA-256",await new Blob([file.name,String(file.size),String(file.lastModified),file.slice(0,65536),file.slice(Math.max(0,file.size-65536))]).arrayBuffer()));
 const key="sb:va:upload:"+Array.from(signature,n=>n.toString(16).padStart(2,"0")).join("");
 let session:Session|undefined;
 let saved:string|null=null;try{saved=localStorage.getItem(key);}catch{}
 const clear=()=>{try{localStorage.removeItem(key);}catch{}};
 const get=async<T>(path:string,init:RequestInit={}):Promise<T>=>{
  const r=await fetch(api+path,{...init,signal});const body=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(Error(body.message||"HTTP "+r.status),{status:r.status});return body;
 };
 const cancel=async()=>{if(session){await fetch(api+"/cinema/archive/upload-status/"+session.uploadId,{method:"DELETE",headers:auth}).catch(()=>{});}clear();};
 try{
  if(saved){try{const old=await get<Session>("/cinema/archive/upload-status/"+encodeURIComponent(saved),{headers:auth});if(Number(old.fileSize)===file.size)session=old;else clear();}catch(e){if((e as {status?:number}).status===404)clear();else throw e;}}
  if(!session){session=await get<Session>("/cinema/uploads",{method:"POST",headers:json,body:JSON.stringify({fileName:file.name,fileSize:file.size,mimeType:file.type||"application/octet-stream"})});try{localStorage.setItem(key,session.uploadId);}catch{}}
  const {uploadId,chunkSize,totalChunks}=session;
  if(!Number.isSafeInteger(chunkSize)||chunkSize<=0||totalChunks!==Math.ceil(file.size/chunkSize))throw Error("Некорректная сессия загрузки");
  const received=new Set((session.received||[]).filter(i=>Number.isInteger(i)&&i>=0&&i<totalChunks));
  const size=(i:number)=>Math.min(chunkSize,file.size-i*chunkSize);
  let done=Array.from(received).reduce((s,i)=>s+size(i),0),next=0;
  const report=()=>onProgress(Math.min(95,Math.round(done/file.size*95)));
  report();
  let stopped=false;
  async function worker(){try{while(!stopped){const i=next++;if(i>=totalChunks)return;if(received.has(i))continue;
    let last:unknown;
    for(let attempt=0;attempt<4;attempt++){if(signal.aborted)throw Error("Отменено");try{
      await get("/cinema/uploads/"+uploadId+"/chunks/"+i,{method:"PUT",headers:{...auth,"Content-Type":"application/octet-stream"},body:file.slice(i*chunkSize,(i+1)*chunkSize)});
      done+=size(i);report();last=undefined;break;
    }catch(e){last=e;if(signal.aborted)throw e;if(attempt<3)await wait(400*2**attempt);}}
    if(last)throw last;
  }}catch(e){stopped=true;throw e;}}
  const outcomes=await Promise.allSettled(Array.from({length:Math.min(3,totalChunks)},()=>worker()));
  const failure=outcomes.find(x=>x.status==="rejected");if(failure?.status==="rejected")throw failure.reason;
  const result=await get<Result>("/cinema/uploads/"+uploadId+"/complete",{method:"POST",headers:auth});
  clear();onProgress(100);return result;
 }catch(e){if(signal.aborted)await cancel();throw e;}
}
export async function videoMetadata(file:File):Promise<{duration_seconds?:number;thumbnail?:string}>{
 const url=URL.createObjectURL(file),video=document.createElement("video");video.preload="metadata";video.muted=true;
 return new Promise(resolve=>{
  let finished=false;let duration:number|undefined;
  const finish=(thumbnail?:string)=>{if(finished)return;finished=true;clearTimeout(timer);video.removeAttribute("src");video.load();URL.revokeObjectURL(url);resolve({duration_seconds:duration,thumbnail});};
  const timer=setTimeout(()=>finish(),7000);
  video.onerror=()=>finish();
  video.onloadedmetadata=()=>{if(Number.isFinite(video.duration))duration=Math.round(video.duration);try{video.currentTime=Math.min(1,Math.max(0,video.duration/3));}catch{finish();}};
  video.onseeked=()=>{try{const c=document.createElement("canvas");c.width=320;c.height=Math.max(1,Math.round(320*video.videoHeight/video.videoWidth));if(c.height>320)c.height=320;const ctx=c.getContext("2d");if(!ctx)return finish();ctx.drawImage(video,0,0,c.width,c.height);finish(c.toDataURL("image/jpeg",.65));}catch{finish();}};
  video.src=url;
 });
}

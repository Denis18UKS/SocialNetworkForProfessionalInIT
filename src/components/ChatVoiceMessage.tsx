import {useEffect,useRef,useState} from "react";
import VoiceMessageBubble from "@/components/VoiceMessageBubble";
import {chatAction,type Scope} from "@/lib/chat-actions";
type Wave={status:string;peaks?:number[];duration?:number};
const waveCache=new Map<string,Wave>();
let waveTail:Promise<unknown>=Promise.resolve();
function queueWave(key:string,body:unknown,active:()=>boolean):Promise<Wave|null>{
 const cached=waveCache.get(key);if(cached)return Promise.resolve(cached);
 const job=waveTail.catch(()=>{}).then(async()=>{
  if(!active())return null;
  const hit=waveCache.get(key);if(hit)return hit;
  for(let i=0;i<4&&active();i++){
   const r=await chatAction<Wave>("voice-waveform","POST",body);
   if(r.status==="done"&&r.peaks?.length===34&&r.peaks.every(v=>Number.isFinite(v)&&v>=0&&v<=1)){
    if(waveCache.size>=300)waveCache.delete(waveCache.keys().next().value!);
    waveCache.set(key,r);return r;
   }
   if(r.status!=="queued")break;
   await new Promise(resolve=>setTimeout(resolve,900));
  }return null;
 });waveTail=job;return job;
}
type Props={src:string;filename?:string;scope:Scope;chatId:number;messageId:number};
export default function ChatVoiceMessage({src,filename,scope,chatId,messageId}:Props){
 const [transcript,setTranscript]=useState<string|undefined>(),[revealed,setRevealed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const generation=useRef(0),running=useRef(false),waveHost=useRef<HTMLDivElement>(null);
 const [wave,setWave]=useState<Wave|null>(null);
 useEffect(()=>{let alive=true,started=false;setWave(null);const token=localStorage.getItem("token");const active=()=>alive&&localStorage.getItem("token")===token;const key=JSON.stringify([token,scope,chatId,messageId,src]);const load=()=>{if(started)return;started=true;void queueWave(key,{scope,chatId,messageId},active).then(r=>{if(active()&&r)setWave(r);}).catch(()=>{});};const observer=typeof IntersectionObserver!=="undefined"?new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){load();observer?.disconnect();}},{rootMargin:"150px"}):null;if(observer&&waveHost.current)observer.observe(waveHost.current);else load();return()=>{alive=false;observer?.disconnect();};},[src,scope,chatId,messageId]);
 useEffect(()=>{setTranscript(undefined);setRevealed(false);setBusy(false);setError("");running.current=false;return()=>{generation.current++;running.current=false;};},[src,scope,chatId,messageId]);
 const transcribe=async()=>{if(running.current)return;running.current=true;const id=++generation.current;setBusy(true);setError("");let retry=true;
  try{const deadline=Date.now()+240000;while(Date.now()<deadline&&id===generation.current){
   const result=await chatAction<{status:string;text?:string}>("transcribe-voice","POST",{scope,chatId,messageId,retry});retry=false;if(id!==generation.current)return;
   if(result.status==="done"){setTranscript(result.text?.trim()||"Речь не обнаружена");setRevealed(true);return;}
   await new Promise(resolve=>setTimeout(resolve,3000));
  }if(id===generation.current)throw Error("Распознавание ещё не завершено. Нажмите повторно.");
  }catch(e){if(id===generation.current)setError((e as Error).message);}
  finally{if(id===generation.current){running.current=false;setBusy(false);}}
 };
 return <div ref={waveHost} className="min-w-0 max-w-full"><VoiceMessageBubble peaks={wave?.peaks} decodedDuration={wave?.duration} src={src} filename={filename} transcript={transcript} revealed={revealed} transcribing={busy} transcriptError={error} onToggleTranscript={()=>setRevealed(v=>!v)} onMissingTranscript={()=>void transcribe()}/></div>;
}

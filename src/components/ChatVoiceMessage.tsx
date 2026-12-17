import {useEffect,useRef,useState} from "react";
import VoiceMessageBubble from "@/components/VoiceMessageBubble";
import {chatAction,type Scope} from "@/lib/chat-actions";
type Props={src:string;filename?:string;scope:Scope;chatId:number;messageId:number};
export default function ChatVoiceMessage({src,filename,scope,chatId,messageId}:Props){
 const [transcript,setTranscript]=useState<string|undefined>(),[revealed,setRevealed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const generation=useRef(0),running=useRef(false);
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
 return <VoiceMessageBubble src={src} filename={filename} transcript={transcript} revealed={revealed} transcribing={busy} transcriptError={error} onToggleTranscript={()=>setRevealed(v=>!v)} onMissingTranscript={()=>void transcribe()}/>;
}

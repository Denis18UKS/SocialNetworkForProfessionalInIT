import {useEffect,useRef,useState} from "react";
import {chatAction,type Scope} from "@/lib/chat-actions";
import {readSettings} from "@/lib/settings";
type Row={id:number;user_id:number;message?:string|null;is_deleted?:number|boolean;sticker_id?:number|null};
type Entry={text:string;original:string};
export function useChatLanguage<T extends Row>(scope:Scope,chatId:number,userId:number|undefined,messages:T[],isVoice:(m:T)=>boolean,settingsVersion:number){
 const [results,setResults]=useState<Record<string,Entry>>({}),[originals,setOriginals]=useState<Record<string,boolean>>({});
 const cache=useRef(new Map<string,Promise<string>>());
 const settings=readSettings(),target=settings.translateLanguage,enabled=settings.autoTranslate;
 const key=(m:T)=>JSON.stringify([scope,chatId,userId,target,m.id,m.message]);
 useEffect(()=>{setOriginals({});setResults({});cache.current.clear();},[scope,chatId,userId,target,enabled]);
 useEffect(()=>{
  if(!enabled||!userId||!chatId)return;
  let alive=true,index=0;const work=messages.filter(m=>Number(m.user_id)!==Number(userId)&&!m.is_deleted&&!m.sticker_id&&!isVoice(m)&&Boolean(m.message?.trim())&&/\p{L}/u.test(m.message||"")).reverse();
  const run=async()=>{while(alive&&index<work.length){const m=work[index++],k=key(m);let pending=cache.current.get(k);if(!pending){pending=chatAction<{text:string}>("translate-message","POST",{scope,chatId,messageId:m.id,target}).then(r=>r.text);cache.current.set(k,pending);const p=pending;p.catch(()=>{if(cache.current.get(k)===p)cache.current.delete(k);});}
   try{const text=await pending;if(alive)setResults(old=>({...old,[k]:{text,original:m.message||""}}));}catch{/* display original; retry on new messages/settings */}
  }};
  void run();void run();void run();return()=>{alive=false;};
 },[scope,chatId,userId,messages,target,enabled,settingsVersion]);
 const translated=(m:T)=>enabled&&Number(m.user_id)!==Number(userId)&&!m.is_deleted?results[key(m)]?.text:undefined;
 return {text:(m:T)=>originals[key(m)]?m.message||"":translated(m)||m.message||"",canToggle:(id:number)=>{const m=messages.find(x=>x.id===id);return Boolean(m&&translated(m)&&translated(m)!==m.message);},showingOriginal:(id:number)=>{const m=messages.find(x=>x.id===id);return Boolean(m&&originals[key(m)]);},toggle:(id:number)=>{const m=messages.find(x=>x.id===id);if(m)setOriginals(old=>({...old,[key(m)]:!old[key(m)]}));}};
}

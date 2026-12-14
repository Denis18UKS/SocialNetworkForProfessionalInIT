import {useEffect,useRef,useState} from "react";
import {chatAction,type Scope} from "@/lib/chat-actions";
type Receipt={delivered:string[];read:string[]};
type Msg={id:number;user_id:number;is_deleted?:boolean|number};
export function useChatReceipts(scope:Scope,chatId:number,userId:number|undefined,messages:Msg[],refs:React.MutableRefObject<Record<number,HTMLDivElement|null>>){
 const [data,setData]=useState<Record<number,Receipt>>({});
 const received=useRef(new Set<number>()),seen=useRef(new Set<number>()),generation=useRef(0);
 const ids=messages.filter(m=>!m.is_deleted).map(m=>m.id).join(",");
 useEffect(()=>{generation.current++;received.current.clear();seen.current.clear();setData({});},[chatId,userId]);
 useEffect(()=>{
 if(!chatId||!userId)return;const gen=generation.current;let stopped=false;
 const incoming=messages.filter(m=>!m.is_deleted&&Number(m.user_id)!==Number(userId));
 const outgoing=messages.filter(m=>!m.is_deleted&&Number(m.user_id)===Number(userId)).map(m=>m.id);
 const ack=async(list:number[],read:boolean)=>{const set=read?seen.current:received.current;const fresh=list.filter(id=>!set.has(id));for(const id of fresh)set.add(id);for(let i=0;i<fresh.length;i+=200){const chunk=fresh.slice(i,i+200);try{await chatAction("receipts/ack","POST",{scope,chatId,messageIds:chunk,read});}catch{if(generation.current===gen)for(const id of chunk)set.delete(id);}}};
 const refresh=async()=>{try{const next={};for(let i=0;i<outgoing.length;i+=200)Object.assign(next,await chatAction("receipts/list","POST",{scope,chatId,messageIds:outgoing.slice(i,i+200)}));if(!stopped&&generation.current===gen)setData(next);}catch{}};
 const check=()=>{void ack(incoming.map(m=>m.id),false);if(document.visibilityState!=="visible"||!document.hasFocus())return;const visible=incoming.filter(m=>{const el=refs.current[m.id];if(!el)return false;const b=el.getBoundingClientRect();const root=el.closest(".overflow-y-auto");const r=root?.getBoundingClientRect();return b.bottom>Math.max(0,r?.top||0)&&b.top<Math.min(innerHeight,r?.bottom||innerHeight)&&b.height>0;}).map(m=>m.id);void ack(visible,true);};
 const evt=(e:Event)=>{const d=(e as CustomEvent).detail;if(d.scope===scope&&Number(d.chatId)===chatId)void refresh();};
 check();void refresh();const timer=window.setInterval(()=>{check();void refresh();},5000);const observer=new IntersectionObserver(check,{threshold:[0,.1,.5]});for(const m of incoming){const el=refs.current[m.id];if(el)observer.observe(el);}window.addEventListener("focus",check);document.addEventListener("visibilitychange",check);window.addEventListener("sb-chat-receipts",evt);
 return()=>{stopped=true;clearInterval(timer);observer.disconnect();window.removeEventListener("focus",check);document.removeEventListener("visibilitychange",check);window.removeEventListener("sb-chat-receipts",evt);};
 },[scope,chatId,userId,ids]);
 return data;
}
export function ReceiptMark({receipt}:{receipt?:Receipt}){
 const state=receipt?.read.length?2:receipt?.delivered.length?1:0;
 const label=state===2?"Прочитано: "+receipt!.read.join(", "):state===1?"Доставлено: "+receipt!.delivered.join(", "):"Отправлено";
 return <span tabIndex={0} role="img" aria-label={label} title={label} className={"inline-flex shrink-0 items-center "+(state===2?"text-[#72e8d0] dark:text-[#72e8d0]":"opacity-80")}><svg width="17" height="13" viewBox="0 0 20 15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{state===0?<path d="M4 8l3.5 3.5L15 4"/>:<><path d="M1.5 8l3.5 3.5L12.5 4"/><path d="M8 9.5l2 2L17.5 4"/></>}</svg></span>;
}

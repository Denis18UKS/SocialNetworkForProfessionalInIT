import { useLayoutEffect,useRef } from "react";
import type { ComponentProps } from "react";
export default function ChatComposerInput(props:ComponentProps<"textarea">){
 const ref=useRef<HTMLTextAreaElement>(null);
 useLayoutEffect(()=>{const el=ref.current;if(!el)return;const resize=()=>{el.style.height="auto";const max=Math.min(218,Math.max(80,window.innerHeight*.32));const height=el.scrollHeight+2;el.style.height=Math.min(max,Math.max(44,height))+"px";el.style.overflowY=height>max?"auto":"hidden";};resize();let width=el.clientWidth;const observer=new ResizeObserver(()=>{if(el.clientWidth!==width){width=el.clientWidth;resize();}});observer.observe(el);window.addEventListener("resize",resize);return()=>{observer.disconnect();window.removeEventListener("resize",resize);};},[props.value]);
 return <textarea {...props} ref={ref} className="block w-full min-w-0 resize-none rounded-xl border border-border bg-background px-3 py-2.5 text-[16px] leading-6 text-foreground outline-none focus:ring-1 focus:ring-primary [overflow-wrap:anywhere]" rows={1}/>;
}
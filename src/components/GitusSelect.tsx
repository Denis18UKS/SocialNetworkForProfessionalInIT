import React from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
type Props = React.SelectHTMLAttributes<HTMLSelectElement>;
export default function GitusSelect({children,value,defaultValue,onChange,className,disabled}:Props) {
 const opts=React.Children.toArray(children).flatMap(c=>React.isValidElement(c)&&c.type==="option"?[c as React.ReactElement<React.OptionHTMLAttributes<HTMLOptionElement>>]:[]);
 const encode=(v:unknown)=>"v:"+String(v??"");
 return <Select disabled={disabled} value={value===undefined?undefined:encode(value)} defaultValue={defaultValue===undefined?undefined:encode(defaultValue)} onValueChange={v=>{const val=v.slice(2);onChange?.({target:{value:val},currentTarget:{value:val}} as React.ChangeEvent<HTMLSelectElement>);}}>
 <SelectTrigger aria-label="Отправитель" className={`rounded-xl border-border bg-background text-foreground hover:border-primary/60 focus:ring-primary/40 ${className||""}`}><SelectValue placeholder="Все участники"/></SelectTrigger>
 <SelectContent position="popper" className="rounded-xl border-border bg-popover text-popover-foreground shadow-xl p-1">
 {opts.map(o=><SelectItem key={encode(o.props.value)} value={encode(o.props.value)} disabled={o.props.disabled} className="rounded-lg py-2.5 focus:bg-primary/15 focus:text-foreground data-[state=checked]:text-primary">{o.props.children}</SelectItem>)}
 </SelectContent></Select>;
}

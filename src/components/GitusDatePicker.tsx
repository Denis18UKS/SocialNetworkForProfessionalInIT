import { useState } from "react";
import { format, parseISO, isValid, startOfDay } from "date-fns";
import { ru } from "date-fns/locale";
import { CalendarDays, X } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";

function parse(value?:string) {
  if(!value) return undefined;
  const d=parseISO(value);
  return isValid(d)?startOfDay(d):undefined;
}
export default function GitusDatePicker({value,onChange,min,max,label}:{value:string;onChange:(value:string)=>void;min?:string;max?:string;label:string}) {
  const [open,setOpen]=useState(false);
  const selected=parse(value), lower=parse(min), upper=parse(max);
  const disabled=[...(lower?[{before:lower}]:[]),...(upper?[{after:upper}]:[])];
  const today=startOfDay(new Date());
  const todayAllowed=(!lower||today>=lower)&&(!upper||today<=upper);
  const choose=(date:Date|undefined)=>{onChange(date?format(date,"yyyy-MM-dd"):"");setOpen(false);};
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button type="button" aria-label={label} className="flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 text-left text-xs font-medium text-foreground transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
        <span className={selected?"truncate":"truncate text-muted-foreground"}>{selected?format(selected,"dd.MM.yyyy"):"дд.мм.гггг"}</span><CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground"/>
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" sideOffset={8} collisionPadding={12} className="z-[150] w-auto max-w-[calc(100vw-24px)] rounded-2xl border-border bg-popover p-2 text-popover-foreground shadow-2xl">
      <Calendar key={String(open)} mode="single" locale={ru} weekStartsOn={1} selected={selected} defaultMonth={selected||lower||upper||today} onSelect={choose} disabled={disabled} initialFocus showOutsideDays className="p-2" classNames={{day_selected:"bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 hover:text-primary-foreground focus:bg-primary focus:text-primary-foreground",day_today:"ring-1 ring-primary/60 text-primary rounded-lg",day:"inline-flex h-9 w-9 items-center justify-center rounded-lg text-sm transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 aria-selected:opacity-100",nav_button:"inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border hover:bg-accent disabled:opacity-40"}}/>
      <div className="flex justify-between gap-2 border-t border-border pt-2">
        <Button type="button" variant="ghost" size="sm" onClick={()=>choose(undefined)}><X className="mr-1 h-3.5 w-3.5"/>Очистить</Button>
        <Button type="button" variant="ghost" size="sm" disabled={!todayAllowed} onClick={()=>choose(today)}>Сегодня</Button>
      </div>
    </PopoverContent>
  </Popover>;
}

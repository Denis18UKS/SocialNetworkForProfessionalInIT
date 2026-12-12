import { useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown, Folder, Home } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandInput, CommandList, CommandItem, CommandEmpty } from "@/components/ui/command";

type Option={value:string;label:string};
const normalize=(s:string)=>s.normalize("NFKC").toLocaleLowerCase("ru").replace(/ё/g,"е").trim();
export function filterArchiveFolders(options:Option[],query:string){
 const terms=normalize(query).split(/\s+/).filter(Boolean);
 return options.filter(o=>terms.every(t=>normalize(o.label).includes(t)));
}
export default function ArchiveFolderPicker({value,onChange,options,label}:{value:string;onChange:(v:string)=>void;options:Option[];label:string}){
 const [open,setOpen]=useState(false);
 const [query,setQuery]=useState("");
 const input=useRef<HTMLInputElement>(null);
 const selected=options.find(o=>o.value===value);
 const visible=useMemo(()=>filterArchiveFolders(options,query),[options,query]);
 const changeOpen=(next:boolean)=>{setOpen(next);setQuery("");};
 return <Popover open={open} onOpenChange={changeOpen}>
  <PopoverTrigger asChild>
   <button type="button" aria-label={label} aria-expanded={open} title={selected?.label} className="flex h-10 w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-input bg-background px-3 text-left text-sm hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
    <span className="truncate">{selected?.label||"Выберите папку"}</span><ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground"/>
   </button>
  </PopoverTrigger>
  <PopoverContent align="start" sideOffset={5} collisionPadding={12} onOpenAutoFocus={e=>{e.preventDefault();input.current?.focus();}} className="z-[100] w-[max(280px,var(--radix-popover-trigger-width))] max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border-border p-0 shadow-xl">
   <Command shouldFilter={false} loop className="rounded-xl">
    <CommandInput ref={input} value={query} onValueChange={setQuery} placeholder="Поиск папки..." aria-label="Поиск папки" className="h-10"/>
    <CommandList className="max-h-[min(320px,45vh,var(--radix-popover-content-available-height))] p-1">
     <CommandEmpty>Папки не найдены</CommandEmpty>
     {visible.map(o=><CommandItem key={o.value} value={o.value} onSelect={()=>{onChange(o.value);changeOpen(false);}} className={"cursor-pointer gap-2 rounded-lg px-2 py-2 data-[selected=true]:bg-primary/15 data-[selected=true]:text-foreground "+(o.value===value?"bg-primary/10 text-primary":"")}>
      {o.value==="root"?<Home className="h-4 w-4 shrink-0"/>:<Folder className="h-4 w-4 shrink-0 text-muted-foreground"/>}
      <span className="min-w-0 flex-1 break-words" title={o.label}>{o.label}</span>
      {o.value===value&&<Check className="h-4 w-4 shrink-0 text-primary"/>}
     </CommandItem>)}
    </CommandList>
    <div className="border-t px-3 py-1.5 text-xs text-muted-foreground">Найдено: {visible.length} из {options.length}</div>
   </Command>
  </PopoverContent>
 </Popover>;
}

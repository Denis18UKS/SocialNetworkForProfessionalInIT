import fs from 'node:fs';
const file='src/components/ChatHistorySearch.tsx';
let s=fs.readFileSync(file,'utf8');
if(s.includes('GITUS_CHAT_FILTERS_V3')){console.log('Chat filters already updated');process.exit(0);}
const start=s.indexOf('{filters&&<div className="sb-search-filters">');
const finish=s.indexOf('</div>}',start);
if(start<0||finish<0||!s.slice(start,finish).includes('Сбросить фильтры'))throw Error('Chat filter section not found: '+file);
const block=`{filters&&<div className="sb-search-filters">
      <label>
        Отправитель
        <Select value={author || "all"} onValueChange={v=>setAuthor(v==="all"?"":v)}>
          <SelectTrigger aria-label="Отправитель" className="h-9 w-full rounded-xl border-border bg-background px-3 text-xs text-foreground hover:border-primary/60 focus:ring-primary/40"><SelectValue/></SelectTrigger>
          <SelectContent position="popper" sideOffset={8} className="z-[150] rounded-xl border-border bg-popover text-popover-foreground p-1 shadow-xl">
            <SelectItem value="all" className="rounded-lg py-2.5 focus:bg-primary/15 focus:text-foreground">Все участники</SelectItem>
            {authors.map(([id,name])=><SelectItem key={id} value={String(id)} className="rounded-lg py-2.5 focus:bg-primary/15 focus:text-foreground data-[state=checked]:text-primary"><span className="flex items-center gap-2"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/15 text-primary text-xs">{name.slice(0,1).toUpperCase()}</span>{name}</span></SelectItem>)}
          </SelectContent>
        </Select>
      </label>
      <label>
        Дата от
        <GitusDatePicker value={from} max={to||undefined} onChange={setFrom} label="Дата от"/>
      </label>
      <label>
        Дата до
        <GitusDatePicker value={to} min={from||undefined} onChange={setTo} label="Дата до"/>
      </label>
      <button className="sb-search-clear" onClick={clear}>Сбросить фильтры</button>
    </div>}`;
s=s.slice(0,start)+block+s.slice(finish+7);
if(!s.includes('from "@/components/ui/select"'))s='import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";\n'+s;
s='// GITUS_CHAT_FILTERS_V3\nimport GitusDatePicker from "@/components/GitusDatePicker";\n'+s;
s=s.replace("'[role=\"dialog\"][data-state=\"open\"]'","'[role=\"dialog\"][data-state=\"open\"], [role=\"listbox\"][data-state=\"open\"]'");
if(/<select\b|type="date"/.test(s))throw Error('Native filter remains');
fs.writeFileSync(file,s);
console.log('GITUS: sender and both date filters replaced');

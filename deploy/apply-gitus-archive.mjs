import fs from 'node:fs';
const change=(file,fn)=>{const s=fs.readFileSync(file,'utf8');const n=fn(s);if(n!==s)fs.writeFileSync(file,n);};
const required=(s,old,next)=>{if(!s.includes(old))throw Error('Missing integration anchor: '+old.slice(0,100));return s.replace(old,next);};
change('backend/socialbird-final-platform.js',s=>{
 if(s.includes('GITUS_ARCHIVE_V1'))return s;
 if(!s.includes("require('./cinema-cloud.cjs')"))throw Error('S3 cinema module is required; refusing legacy backend');
 return required(s,'    const getUserId = (req) => Number(req.user?.id || req.userId || req.user?.userId || 0);','    const getUserId = (req) => Number(req.user?.id || req.userId || req.user?.userId || 0);\n    // GITUS_ARCHIVE_V1\n    require("./video-archive.cjs").registerVideoArchive({app,db,auth,getUserId,jwtSecret});');
});
change('src/pages/CinemaParty.tsx',s=>{
 if(s.includes('GITUS_ARCHIVE_V1'))return s;
 s='// GITUS_ARCHIVE_V1\nimport VideoArchive from "@/components/VideoArchive";\n'+s;
 s=required(s,'"rooms" | "library" | "mine" | "create"','"rooms" | "library" | "mine" | "create" | "archive"');
 const anchor='      {tab === "rooms" &&';
 s=required(s,anchor,'      {tab === "archive" && <VideoArchive onRoom={(url,name)=>{setMediaUrl(url);setRoomName(name);setSourceType("upload");setTab("create");}}/>}\n'+anchor);
 const button='<Button variant={tab === "create" ? "default" : "outline"} onClick={() => setTab("create")} className="shrink-0">Создать</Button>';
 return required(s,button,button+'\n        <Button variant={tab === "archive" ? "default" : "outline"} onClick={() => setTab("archive")} className="shrink-0">Видеоархив</Button>');
});
change('src/lib/cinema-upload.ts',s=>{
 if(s.includes('GITUS_ARCHIVE_V1'))return s;
 s='// GITUS_ARCHIVE_V1\n'+s;
 s=required(s,'  file: File;\n  onProgress?','  file: File;\n  signal?: AbortSignal;\n  onProgress?');
 s=required(s,'({ file, onProgress }: UploadOptions)','({ file, onProgress, signal }: UploadOptions)');
 s=s.replace(/method: "(POST|PUT)",/g,'method: "$1", signal,');
 s=required(s,'        lastError = error instanceof Error','        if (signal?.aborted) throw error;\n        lastError = error instanceof Error');
 return s;
});
change('src/components/ChatHistorySearch.tsx',s=>{
 if(s.includes('GITUS_CUSTOM_SENDER_V2'))return s;
 s='// GITUS_CUSTOM_SENDER_V2\nimport { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";\n'+s;
 const old='<select value={author}';
 if(!s.includes(old))throw Error('V3.2 sender filter not found');
 const start=s.indexOf(old),end=s.indexOf('</select>',start)+9;
 if(end<start||!s.slice(start,end).includes('Все участники'))throw Error('Invalid sender filter');
 const jsx='<Select value={author || "all"} onValueChange={v=>setAuthor(v==="all"?"":v)}>\n          <SelectTrigger aria-label="Отправитель" className="w-full rounded-xl border-border bg-background text-foreground hover:border-primary/60 focus:ring-primary/40"><SelectValue/></SelectTrigger>\n          <SelectContent position="popper" className="rounded-xl border-border bg-popover text-popover-foreground p-1 shadow-xl z-[100]">\n            <SelectItem value="all" className="rounded-lg py-2.5 focus:bg-primary/15 focus:text-foreground">Все участники</SelectItem>\n            {authors.map(([id,name])=><SelectItem key={id} value={String(id)} className="rounded-lg py-2.5 focus:bg-primary/15 focus:text-foreground data-[state=checked]:text-primary"><span className="flex items-center gap-2"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/15 text-primary text-xs">{name.slice(0,1).toUpperCase()}</span>{name}</span></SelectItem>)}\n          </SelectContent>\n        </Select>';
 return s.slice(0,start)+jsx+s.slice(end);
});
console.log('GITUS integrations applied');

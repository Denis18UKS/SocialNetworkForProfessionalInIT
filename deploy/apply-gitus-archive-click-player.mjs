import fs from 'node:fs';
const path='src/components/VideoArchive.tsx';
let s=fs.readFileSync(path,'utf8');
if(s.includes('GITUS_ARCHIVE_OWNER_CLICK_PLAYER_V1')){
 console.log('Owner archive click player already installed');
}else{
 const required=(old,next)=>{if(!s.includes(old))throw Error('Missing archive player integration: '+old.slice(0,100));s=s.replace(old,next);};
 const preview='<button className="aspect-video w-full rounded-lg bg-muted flex items-center justify-center" onClick={()=>void watch(v)}>';
 required(preview,'<button type="button" aria-label={"Открыть видео: "+v.name} className="group/preview relative aspect-video w-full overflow-hidden rounded-lg bg-muted flex items-center justify-center cursor-pointer focus-visible:ring-2 focus-visible:ring-primary" onClick={()=>void watch(v)}>');
 s=s.replace('absolute bottom-20 right-4 bg-black/80','absolute bottom-2 right-2 bg-black/80');
 const selection='</button><button type="button" aria-label="Выбрать видео"';
 required(selection,'<span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20 opacity-100 transition-opacity sm:opacity-0 sm:group-hover/preview:opacity-100 sm:group-focus-visible/preview:opacity-100"><span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/90 text-primary-foreground shadow-lg"><ArchivePlay className="ml-1 h-7 w-7 fill-current"/></span></span>'+selection);
 const start=s.indexOf('  {playing&&<div role="dialog"');
 if(start<0)throw Error('Owner playback dialog not found');
 const end=s.indexOf('\n',start);
 const line=s.slice(start,end<0?s.length:end);
 const contentStart=line.indexOf('<div className="flex justify-between items-center mb-3">');
 const closeHeader='</Button></div>';
 const headerEnd=line.indexOf(closeHeader,contentStart);
 if(contentStart<0||headerEnd<0||!line.endsWith('</div></div>}'))throw Error('Owner playback dialog format changed');
 const body=line.slice(headerEnd+closeHeader.length,-'</div></div>}'.length);
 if(!body.includes('<video')||!body.includes('playing.url'))throw Error('Owner playback element missing');
 const next='  {playing&&<ArchiveDialog open onOpenChange={open=>{if(!open)setPlaying(null);}}><ArchiveDialogContent aria-describedby={undefined} className="w-[calc(100vw-24px)] max-w-6xl max-h-[95dvh] overflow-y-auto rounded-xl p-3 sm:p-4"><ArchiveDialogTitle className="break-all pr-8 text-base">{playing.video.name}</ArchiveDialogTitle>'+body+'</ArchiveDialogContent></ArchiveDialog>}';
 s=s.replace(line,next);
 s='// GITUS_ARCHIVE_OWNER_CLICK_PLAYER_V1\nimport { Play as ArchivePlay } from "lucide-react";\nimport { Dialog as ArchiveDialog, DialogContent as ArchiveDialogContent, DialogTitle as ArchiveDialogTitle } from "@/components/ui/dialog";\n'+s;
 fs.writeFileSync(path,s);
 console.log('Owner preview opens a portal-based large player');
}

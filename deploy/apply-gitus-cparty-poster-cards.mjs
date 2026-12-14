import fs from 'node:fs';
const file='src/pages/CinemaParty.tsx';
let s=fs.readFileSync(file,'utf8');
if(!s.includes('GITUS_CPARTY_POSTER_CARDS_V1')){
 const start=s.indexOf('{filteredLibrary.map((item) => (');
 if(start<0)throw Error('C-Party catalog cards not found');
 const end=s.indexOf('{!filteredLibrary.length',start);
 if(end<0||!s.slice(start,end).includes('item.poster_url')||!s.slice(start,end).includes('/c-party/title/'))throw Error('Unexpected catalog layout; no files changed');
 const grid=s.lastIndexOf('<div className="grid ',start);
 if(grid<0||start-grid>250)throw Error('Catalog grid not found');
 const gridEnd=s.indexOf('>',grid)+1;
 const replacement=[
 '{filteredLibrary.map((item) => (',
 '              <button key={item.id} type="button" onClick={()=>navigate("/c-party/title/"+item.id)} className="group flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card text-left shadow-sm transition hover:border-primary/60 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">',
 '                <div className="relative aspect-[2/3] w-full overflow-hidden bg-muted">',
 '                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center text-muted-foreground"><Film className="h-9 w-9 opacity-50"/><span className="text-xs">Постер не добавлен</span></div>',
 '                  {item.poster_url&&<img key={item.poster_url} src={cpartyPosterUrl(item.poster_url)} alt={"Постер: "+item.title} loading="lazy" decoding="async" onLoad={e=>{e.currentTarget.style.display="block";}} onError={e=>{e.currentTarget.style.display="none";}} className="absolute inset-0 h-full w-full object-contain bg-muted"/>}',
 '                  <span className="absolute left-2 top-2 rounded-md bg-black/70 px-2 py-1 text-[10px] font-medium text-white backdrop-blur-sm">{item.content_type==="series"?"Сериал":"Фильм"}</span>',
 '                </div>',
 '                <div className="flex flex-1 flex-col gap-1 p-3"><h3 title={item.title} className="line-clamp-2 min-h-[2.5rem] text-sm font-semibold leading-5">{item.title}</h3>',
 '                  <div className="text-xs text-muted-foreground">{item.release_year||"Год не указан"}{item.release_end_year&&item.release_end_year!==item.release_year?"–"+item.release_end_year:""}</div>',
 '                  {item.genres&&<div className="line-clamp-2 text-xs text-muted-foreground">{item.genres}</div>}',
 '                </div>',
 '              </button>',
 '            ))}',
 '            '
 ].join('\n');
 s=s.slice(0,start)+replacement+s.slice(end);
 s=s.slice(0,grid)+'<div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">'+s.slice(gridEnd);
 s=s.replace('{!filteredLibrary.length && <Card>','{!filteredLibrary.length && <Card className="col-span-full">');
 s='// GITUS_CPARTY_POSTER_CARDS_V1\nimport { assetUrl as cpartyAssetUrl } from "@/lib/settings";\n'+s;
 const anchor='const CinemaParty = () => {';
 if(!s.includes(anchor))throw Error('CinemaParty component not found');
 s=s.replace(anchor,'const cpartyPosterUrl=(value:string)=>/^data:image\\/(?:png|jpeg|webp|gif);base64,/i.test(value)?value:cpartyAssetUrl(value);\n\n'+anchor);
 fs.writeFileSync(file,s);
}
console.log('Vertical C-Party poster cards applied');

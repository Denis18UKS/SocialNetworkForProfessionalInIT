import fs from 'node:fs';
const files=['src/App.tsx','src/pages/Login.tsx','src/components/VideoArchive.tsx'];
const sources=Object.fromEntries(files.map(f=>[f,fs.readFileSync(f,'utf8')]));
const required=(s,old,next)=>{if(!s.includes(old))throw Error('Missing integration point: '+old.slice(0,100));return s.replace(old,next);};
let app=sources[files[0]], login=sources[files[1]], archive=sources[files[2]];
if(!app.includes('GITUS_ARCHIVE_SHARE_V1')){
 app=required(app,'<Route path="/c-party" element={<CinemaParty />} />','<Route path="/c-party" element={<CinemaParty />} />\n                <Route path="/c-party/shared/:kind/:id" element={<SharedVideoArchive />} />');
 app='// GITUS_ARCHIVE_SHARE_V1\nimport SharedVideoArchive from "@/pages/SharedVideoArchive";\n'+app;
}
if(!login.includes('GITUS_ARCHIVE_SHARE_RETURN_V1')){
 login=required(login,'if (data.user.role === "admin") {','const archiveShareReturn = takeArchiveShareReturn();\n        if (archiveShareReturn) {\n          navigate(archiveShareReturn, { replace: true });\n        } else if (data.user.role === "admin") {');
 login='// GITUS_ARCHIVE_SHARE_RETURN_V1\nimport { takeArchiveShareReturn } from "@/lib/archive-share";\n'+login;
}
if(!archive.includes('GITUS_ARCHIVE_SHARE_V1')){
 const old='const url=api+"/cinema/archive/shared/"+kind+"/"+id+(access.visibility==="link"?"?key="+encodeURIComponent(access.share_token):"");';
 archive=required(archive,old,'const url=window.location.origin+archiveSharePath(kind,id,access.visibility==="link"?access.share_token:undefined);');
 archive=required(archive,'await navigator.clipboard.writeText(url);','await navigator.clipboard.writeText(url);toast.success("Ссылка скопирована");');
 archive=required(archive,'onClick={()=>void link(kind,item.id,item.share_token)}>Копировать ссылку</Button>','onClick={()=>void link(kind,item.id,item.share_token)}>{kind==="video"?"Копировать ссылку на видео":"Копировать ссылку"}</Button>');
 const cardEnd='  </article>)}</div>';
 archive=required(archive,cardEnd,'  <Button type="button" variant="outline" size="sm" className="w-full rounded-lg gap-2" onClick={()=>void link("video",v.id,v.share_token)}><Link size={15}/>Поделиться видео</Button>\n'+cardEnd);
 archive='// GITUS_ARCHIVE_SHARE_V1\nimport { archiveSharePath } from "@/lib/archive-share";\nimport { toast } from "sonner";\n'+archive;
}
fs.writeFileSync(files[0],app);
fs.writeFileSync(files[1],login);
fs.writeFileSync(files[2],archive);
console.log('Guest share route, post-login return and per-video sharing wired');

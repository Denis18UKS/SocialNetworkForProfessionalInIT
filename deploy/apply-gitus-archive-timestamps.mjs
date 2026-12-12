import fs from 'node:fs';
const backend='backend/video-archive.cjs';
const archive='src/components/VideoArchive.tsx';
let b=fs.readFileSync(backend,'utf8'),a=fs.readFileSync(archive,'utf8');
const replace=(s,old,next)=>{if(!s.includes(old))throw Error('Missing integration point: '+old.slice(0,120));return s.replace(old,next);};
if(!b.includes('GITUS_GUEST_FOLDERS_V1')){
 const start=b.indexOf("  all=await rows('SELECT * FROM va_videos WHERE owner=?',[owner]);");
 const end=b.indexOf("  const esc=",start);
 if(start<0||end<0||!b.slice(start,end).includes("if(req.query.format==='json')"))throw Error('Shared archive route integration point not found');
 b=b.slice(0,start)+String.raw`  let sharedFolders=[],out=[];
  if(kind==='video'){
   out=[publicVideo(root)];
  }else{
   const [ownerAccount,allFolders,allVideos]=await Promise.all([
    account(owner),
    rows('SELECT * FROM va_folders WHERE owner=? ORDER BY name',[owner]),
    rows('SELECT * FROM va_videos WHERE owner=? ORDER BY uploaded_at DESC',[owner])
   ]);
   const tree=sharedArchiveTree({rootId:kind==='folder'?root.id:null,account:ownerAccount,folders:allFolders,videos:allVideos,key});
   sharedFolders=tree.folders;
   out=tree.videos.map(publicVideo);
  }
  if(req.query.format==='json')return res.json({name:root.name||'Видеоархив',folders:sharedFolders,root_folder_id:kind==='folder'?root.id:null,videos:out});
`+b.slice(end);
 const legacyAnchor="  const cards=out.map(v=>";
 b=replace(b,legacyAnchor,`  const legacyRoot=kind===\'folder\'?String(root.id):null;
  const legacyFolders=sharedFolders.filter(f=>(f.parent_id==null?null:String(f.parent_id))===legacyRoot);
  const folderCards=legacyFolders.map(f=>{const url=\'/cinema/archive/shared/folder/\'+encodeURIComponent(f.id)+(typeof key===\'string\'&&key?\'?key=\'+encodeURIComponent(key):\'\');return \'<p><a href="\'+esc(url)+\'">📁 \'+esc(f.name)+\'</a></p>\';}).join(\'\');
  const legacyVideos=kind===\'video\'?out:out.filter(v=>(v.folder_id==null?null:String(v.folder_id))===legacyRoot);
  const cards=legacyVideos.map(v=>`);
 b=replace(b,"+title+\'</h1><section>\'+ (cards||\'<p>Нет доступных видеозаписей.</p>\')","+title+\'</h1>\'+folderCards+\'<section>\'+ (cards||\'<p>Нет доступных видеозаписей.</p>\')");
 b="// GITUS_GUEST_FOLDERS_V1\nconst {sharedArchiveTree}=require('./archive-shared-tree.cjs');\n"+b;
}
if(!a.includes('GITUS_ARCHIVE_TIMESTAMP_V1')){
 if(!a.includes('GITUS_ARCHIVE_SHARE_V1'))throw Error('Install guest sharing update first');
 a=replace(a,'const link=async(kind:string,id:string|number,key:string)=>','const link=async(kind:string,id:string|number,key:string,time?:number)=>');
 a=replace(a,'archiveSharePath(kind,id,access.visibility==="link"?access.share_token:undefined)','archiveSharePath(kind,id,access.visibility==="link"?access.share_token:undefined,time)');
 a=replace(a,'setError("Сначала разрешите публичный доступ или доступ по ссылке");return;','toast.error("Сначала разрешите публичный доступ или доступ по ссылке");return false;');
 a=replace(a,'setError("Для отдельной ссылки установите режим «По ссылке» у самого видео или папки, чтобы не раскрывать ключ родительского архива.");return;','toast.error("Для отдельной ссылки установите режим «По ссылке» у самого видео или папки, чтобы не раскрывать ключ родительского архива.");return false;');
 a=replace(a,'catch{window.prompt("Ссылка",url);}};','catch{window.prompt("Ссылка",url);}return true;};');
 a=replace(a,'const fileRef=useRef<HTMLInputElement>(null);','const fileRef=useRef<HTMLInputElement>(null);\n const archivePlayerRef=useRef<HTMLVideoElement>(null);\n const [timestampShare,setTimestampShare]=useState<{video:Video;time:number;duration?:number}|null>(null);');
 a=replace(a,'{kind==="video"&&<><Button','{kind==="video"&&<><Button variant="ghost" className="w-full justify-start" onClick={()=>{setTimestampShare({video:item as Video,time:0,duration:(item as Video).duration_seconds});setMenu("");}}>Поделиться с таймкодом</Button><Button');
 a=replace(a,'<video controls autoPlay playsInline src={playing.url}','<div className="mb-2 flex justify-end"><Button type="button" variant="outline" size="sm" onClick={()=>{const player=archivePlayerRef.current;setTimestampShare({video:playing.video,time:player?.currentTime||0,duration:player&&Number.isFinite(player.duration)?player.duration:playing.video.duration_seconds});}}>Поделиться с таймкодом</Button></div><video ref={archivePlayerRef} controls autoPlay playsInline src={playing.url}');
 a=replace(a,' </section>;\n}', '  {timestampShare&&<ArchiveTimestampShare title={timestampShare.video.name} initialTime={timestampShare.time} duration={timestampShare.duration} onShare={time=>link("video",timestampShare.video.id,timestampShare.video.share_token,time)} onClose={()=>setTimestampShare(null)}/>}\n </section>;\n}');
 a='// GITUS_ARCHIVE_TIMESTAMP_V1\nimport ArchiveTimestampShare from "@/components/ArchiveTimestampShare";\n'+a;
}
fs.writeFileSync(backend,b);fs.writeFileSync(archive,a);
console.log('Guest folders and video timestamp sharing integrated');

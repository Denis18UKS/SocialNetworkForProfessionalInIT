import fs from 'node:fs';
const marker='GITUS_CPARTY_S3_V2';
const replace=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Missing/ambiguous: '+a.slice(0,120));return s.replace(a,()=>b);};
const patch=(p,fn)=>{const s=fs.readFileSync(p,'utf8');if(s.includes(marker))return;const out=fn(s);fs.writeFileSync(p,'// '+marker+'\n'+out);};
patch('backend/admin-cinema-library.js',s=>{
 const anchor='  const normalizeTitleBody =';
 s=replace(s,anchor,'  require("./cparty-s3.cjs").registerUploads({app,db,auth:verifyDesktopAdmin,userId:req=>req.desktopAdmin.id,admin:true});\n'+anchor);
 // Prevent the old local-file normalization operation from creating new disk copies.
 const normal="app.post('/admin/desktop/cinema/normalize-existing',";
 if(s.includes(normal))s=replace(s,normal,"app.post('/admin/desktop/cinema/legacy-normalize-disabled',");
 const legacy='  app.post(\'/admin/desktop/cinema/uploads\',';
 // Keep old source intact but make local write routes unreachable even if registration order changes.
 s=s.replaceAll("'/admin/desktop/cinema/uploads","'/admin/desktop/cinema/legacy-uploads-disabled").replaceAll('"/admin/desktop/cinema/uploads','"/admin/desktop/cinema/legacy-uploads-disabled');
 // Do not expose the old disabled routes under new names either.
 s=s.replace(/app\.(post|put|get)\((['"])\/admin\/desktop\/cinema\/legacy-uploads-disabled[^'"]*\2/g,m=>m.replace(/app\.(post|put|get)/,'disabledLocalRoutes.$1'));
 s=s.replace(/app\.post\((['"])\/admin\/desktop\/cinema\/legacy-normalize-disabled\1/g,'disabledLocalRoutes.post($1/admin/desktop/cinema/legacy-normalize-disabled$1');
 s=replace(s,anchor,'  const disabledLocalRoutes={get(){},post(){},put(){}};\n  app.post("/admin/desktop/cinema/normalize-existing",verifyDesktopAdmin,(_req,res)=>res.status(409).json({message:"Локальная конвертация отключена. Используйте совместимый MP4 (H.264/AAC) или WebM."}));\n'+anchor);
 return s;
});
patch('backend/socialbird-final-platform.js',s=>{
 const anchor='    const getUserId = (req) => Number(req.user?.id || req.userId || req.user?.userId || 0);';
 s=replace(s,anchor,anchor+'\n    const cpartyS3=require("./cparty-s3.cjs");\n    cpartyS3.registerUploads({app,db,auth,userId:getUserId});');
 // Preserve existing cloud ownership checks for VA and extend to custom uploads.
 const ownChecks=[...s.matchAll(/await\s+(?:\w+\.)?ownsUrl\(\s*mediaUrl\s*,\s*userId\s*\)/g)];
 if(ownChecks.length>1)throw Error('Ambiguous room media ownership check');
 if(ownChecks.length===1){const m=ownChecks[0][0];s=replace(s,m,'((await cpartyS3.ownsUrl(db,mediaUrl,userId)) ?? ('+m+'))');}
 const sourceAnchor="        if (sourceType === 'upload' && !mediaUrl)";
 const index=s.indexOf(sourceAnchor);if(index<0)throw Error('Room source validation missing');
 const lineEnd=s.indexOf('\n',index);
 s=s.slice(0,lineEnd)+[
 '\n        if(sourceType==="upload"&&String(mediaUrl).startsWith(cpartyS3.URL_PREFIX)&&!await cpartyS3.ownsUrl(db,mediaUrl,userId))return res.status(403).json({message:"Видео не принадлежит вам."});',
 '        if(sourceType==="library"){',
 '            const [[selected]]=await db.query("SELECT id,content_type,media_url FROM cinema_titles WHERE id=? AND is_public=1",[titleId]);',
 '            if(!selected)return res.status(404).json({message:"Фильм или сериал недоступен."});',
 '            if(selected.content_type==="series"){',
 '                const [[ep]]=await db.query("SELECT id FROM cinema_episodes WHERE title_id=? AND id=? AND media_url IS NOT NULL AND media_url<>\\x27\\x27",[titleId,episodeId]);',
 '                if(!ep)return res.status(400).json({message:"Выберите доступную серию."});',
 '            }else if(!selected.media_url||episodeId)return res.status(400).json({message:"Фильм пока недоступен или выбрана неверная серия."});',
 '        }'
 ].join('\n')+s.slice(lineEnd);
 // Reject stale source fields without touching the existing room/playlist/guest logic.
 s=replace(s,'const titleId = req.body?.titleId ? Number(req.body.titleId) : null;','const titleId = sourceType === "library" && req.body?.titleId ? Number(req.body.titleId) : null;');
 s=s.replace('const episodeId = req.body?.episodeId ? Number(req.body.episodeId) : null;','const episodeId = sourceType === "library" && req.body?.episodeId ? Number(req.body.episodeId) : null;');
 s=replace(s,"const mediaUrl = req.body?.mediaUrl ? String(req.body.mediaUrl).slice(0, 700) : null;","const mediaUrl = sourceType === \"upload\" && req.body?.mediaUrl ? String(req.body.mediaUrl).slice(0, 700) : null;");
 const stateLine="        await db.query('UPDATE cinema_rooms SET playback_position = ?, playback_state = ?, playback_updated_at = NOW(), episode_id = COALESCE(?, episode_id) WHERE id = ?',";
 if(s.includes(stateLine))s=replace(s,stateLine,'        if(episodeId){const [[validEpisode]]=await db.query("SELECT e.id FROM cinema_episodes e JOIN cinema_rooms r ON r.title_id=e.title_id WHERE r.id=? AND e.id=? AND e.media_url IS NOT NULL",[roomId,episodeId]);if(!validEpisode)return res.status(400).json({message:"Серия не принадлежит сериалу."});}\n'+stateLine);
 return s;
});
patch('backend/cinema-stream.js',s=>{
 if(!s.includes('authorizeStream'))throw Error('Protected C-Party stream is required; refusing to bypass guest access.');
 const line=s.split('\n').find(l=>/const mediaUrl\s*=/.test(l)&&l.includes('resolved_media_url'));
 if(!line)throw Error('Stream media URL missing');
 const i=s.indexOf(line);
 if(s.indexOf('await authorizeStream')>i||!s.slice(0,i).includes('await authorizeStream'))throw Error('Stream authorization must precede media serving');
 return replace(s,line,line+'\n        try { if(await require("./cparty-s3.cjs").serveMedia(req,res,db,mediaUrl))return; } catch(error){console.error("C-Party S3 stream:",error.message);if(!res.headersSent)res.status(503).end();else res.destroy();return;}');
});
patch('src/pages/CinemaParty.tsx',s=>{
 s='import { useLocation as useCinemaLocation } from "react-router-dom";\n'+s;
 const anchor='  const [titleId, setTitleId] = useState<number | null>(null);';
 s=replace(s,anchor,anchor+'\n  const [episodeId,setEpisodeId]=useState<number|null>(null);\n  const [episodes,setEpisodes]=useState<{id:number;season_number:number;episode_number:number;episode_title?:string}[]>([]);\n  const [libraryKind,setLibraryKind]=useState<"movie"|"series">("movie");\n  const cinemaLocation=useCinemaLocation();\n  useEffect(()=>{const p=new URLSearchParams(cinemaLocation.search);if(p.get("tab")==="create"){setTab("create");setSourceType("library");const id=Number(p.get("title"));if(id>0)setTitleId(id);const ep=Number(p.get("episode"));setEpisodeId(ep>0?ep:null);}else if(p.get("tab")==="movies"||p.get("tab")==="series"){setTab("library");setLibraryKind(p.get("tab")==="series"?"series":"movie");}},[cinemaLocation.key,cinemaLocation.search]);\n  useEffect(()=>{let active=true;setEpisodes([]);const selected=library.find(x=>Number(x.id)===Number(titleId));if(titleId&&!selected)return()=>{active=false;};if(selected)setLibraryKind(selected.content_type);if(titleId&&selected?.content_type==="series"){fetch(api+"/cinema/library/"+titleId,{headers}).then(r=>r.ok?r.json():null).then(d=>{if(active&&Array.isArray(d?.episodes)){setEpisodes(d.episodes);setEpisodeId(old=>d.episodes.some((e:{id:number})=>Number(e.id)===Number(old))?old:null);}}).catch(()=>{});}else setEpisodeId(null);return()=>{active=false;};},[titleId,library.find(x=>Number(x.id)===Number(titleId))?.content_type,token]);');
 s=replace(s,'library.filter((item) => !query ||','library.filter((item) => item.content_type===libraryKind && (!query ||');
 s=replace(s,'.includes(query.toLowerCase())), [library, query]);','.includes(query.toLowerCase()))), [library, query, libraryKind]);');
 s=replace(s,'      setMediaUrl(result.mediaUrl);','      setMediaUrl(result.mediaUrl);\n      setSourceType("upload");setTitleId(null);setEpisodeId(null);');
 s=replace(s,'    if (sourceType === "upload" && !mediaUrl)', '    if(sourceType==="library"&&library.find(x=>Number(x.id)===Number(titleId))?.content_type==="series"&&!episodeId)return window.alert("Выберите серию");\n    if (sourceType === "upload" && !mediaUrl)');
 const payload=/sourceType,\s*titleId,\s*mediaUrl(?=\s*[,}])/;
 if(!payload.test(s))throw Error('Room request body not found');
 s=s.replace(payload,'sourceType, titleId:sourceType==="library"?titleId:null, episodeId:sourceType==="library"?episodeId:null, mediaUrl:sourceType==="upload"?mediaUrl:null');
 const nav=s.split('\n').find(l=>l.includes('setTab("library")')&&l.includes('>Библиотека</Button>'));
 if(nav){s=replace(s,nav,nav.replace('onClick={() => setTab("library")}','onClick={() => {setTab("library");setLibraryKind("movie");}}').replace('>Библиотека</Button>','>Фильмы</Button>')+'\n        '+nav.trim().replace('tab === "library"','tab === "library"&&libraryKind==="series"').replace('onClick={() => setTab("library")}','onClick={() => {setTab("library");setLibraryKind("series");}}').replace('>Библиотека</Button>','>Сериалы</Button>'));s=s.replace('variant={tab === "library" ? "default"','variant={tab === "library"&&libraryKind==="movie" ? "default"');}
 else throw Error('Library navigation not recognized');
 s=s.replace('placeholder="Поиск фильма, сериала или жанра…"','placeholder={libraryKind==="movie"?"Поиск фильма или жанра…":"Поиск сериала или жанра…"}');
 s=s.replace('Библиотека пока пуста. Она предназначена для собственного или разрешённого медиаконтента.','В этом разделе пока нет подходящих видео.');
 const list=s.split('\n').find(l=>l.includes('library.map((item)')&&l.includes('setTitleId(item.id)'));
 if(!list)throw Error('Room library selection not recognized');
 s=replace(s,list,'                <div className="space-y-2"><div className="flex gap-2"><Button type="button" size="sm" variant={libraryKind==="movie"?"default":"outline"} onClick={()=>setLibraryKind("movie")}>Фильмы</Button><Button type="button" size="sm" variant={libraryKind==="series"?"default":"outline"} onClick={()=>setLibraryKind("series")}>Сериалы</Button></div>\n'+list.replace('library.map((item)','library.filter(item=>item.content_type===libraryKind).map((item)').replace('onClick={() => setTitleId(item.id)}','onClick={() => {setTitleId(item.id);setEpisodeId(null);}}')+'\n                {library.find(x=>Number(x.id)===Number(titleId))?.content_type==="series"&&<label className="block space-y-1 text-sm">Серия<select className="w-full rounded-md border bg-background p-2" value={episodeId??""} onChange={e=>setEpisodeId(Number(e.target.value)||null)}><option value="">Выберите серию</option>{episodes.map(ep=><option key={ep.id} value={ep.id}>Сезон {ep.season_number}, серия {ep.episode_number}{ep.episode_title?" — "+ep.episode_title:""}</option>)}</select></label>}</div>');
 s=s.replace('onClick={() => setSourceType("upload")}','onClick={() => {setSourceType("upload");setTitleId(null);setEpisodeId(null);}}');
 s=s.replace('Видео загружено без перекодирования.','Видео готово к просмотру.');
 s=s.replace('Выбрать видео без сжатия','Выбрать своё видео (S3)');
 return s;
});
patch('src/pages/CinemaTitle.tsx',s=>{
 const anchor='          <p className="whitespace-pre-wrap';
 const i=s.indexOf(anchor);if(i<0)throw Error('Title description missing');
 s=s.slice(0,i)+'          {title.content_type!=="series"&&<Button onClick={()=>navigate("/c-party?tab=create&title="+title.id)}>Смотреть вместе</Button>}\n'+s.slice(i);
 const ep='Сезон {episode.season_number}, серия {episode.episode_number}';
 if(!s.includes(ep))throw Error('Episode listing missing');
 return s.replace(ep,ep).replace('{episode.duration_minutes} мин.</div>}</CardContent>','{episode.duration_minutes} мин.</div>}<Button className="mt-2" size="sm" onClick={()=>navigate("/c-party?tab=create&title="+title.id+"&episode="+episode.id)}>Смотреть серию</Button></CardContent>');
});
console.log(marker+' applied');

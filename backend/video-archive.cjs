const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const fs = require('node:fs/promises');
const path = require('node:path');
const cloud = require('./cinema-cloud.cjs');
const store = require('./video-store.cjs');
const id = () => crypto.randomUUID();
const token = () => crypto.randomBytes(32).toString('hex');
const modes = ['private','public','link','inherit'];
const clean = v => String(v ?? '').trim().slice(0,180);
const validId = v => typeof v === 'string' && /^[a-f0-9-]{36}$/.test(v);
function registerVideoArchive({app,db,auth,getUserId,jwtSecret}) {
 const ticketSecret=crypto.createHmac('sha256',jwtSecret).update('socialbird-va-stream-v1').digest('hex');
 let ready;
 const schema = () => ready ||= (async()=>{
  await db.query("CREATE TABLE IF NOT EXISTS va_accounts (owner BIGINT PRIMARY KEY, visibility VARCHAR(10) NOT NULL DEFAULT 'private', share_token CHAR(64) NOT NULL UNIQUE)");
  await db.query("CREATE TABLE IF NOT EXISTS va_folders (id CHAR(36) PRIMARY KEY, owner BIGINT NOT NULL, parent_id CHAR(36) NULL, name VARCHAR(180) NOT NULL, visibility VARCHAR(10) NOT NULL DEFAULT 'inherit', share_token CHAR(64) NOT NULL UNIQUE, INDEX(owner,parent_id))");
  await db.query("CREATE TABLE IF NOT EXISTS va_videos (id CHAR(36) PRIMARY KEY, owner BIGINT NOT NULL, folder_id CHAR(36) NULL, name VARCHAR(180) NOT NULL, media_name VARCHAR(100) NOT NULL UNIQUE, bytes BIGINT NOT NULL, mime VARCHAR(255) NOT NULL, recorded_at DATETIME NULL, duration_seconds INT NULL, thumbnail MEDIUMTEXT NULL, uploaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, visibility VARCHAR(10) NOT NULL DEFAULT 'inherit', share_token CHAR(64) NOT NULL UNIQUE, INDEX(owner,folder_id))");
 })().catch(e=>{ready=null;throw e;});
 const wrap = fn => async(req,res)=>{try {await schema();res.set('Cache-Control','private, no-store');await fn(req,res);} catch(e){console.error('Video archive:',e.message);if(!res.headersSent)res.status(e.status||500).json({message:e.status?e.message:'Ошибка видеоархива'});else res.destroy();}};
 const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
 const own=fn=>[auth,wrap(async(req,res)=>{const u=getUserId(req);if(!u)fail(401,'Требуется вход');await db.query('INSERT IGNORE INTO va_accounts(owner,share_token) VALUES(?,?)',[u,token()]);return fn(req,res,u);})];
 const rows=async(sql,args)=> (await db.query(sql,args))[0];
 const account=async u=>(await rows('SELECT * FROM va_accounts WHERE owner=?',[u]))[0];
 const folder=async(u,f)=>{if(f==null||f==='')return null;if(!validId(f))fail(400,'Некорректная папка');const x=(await rows('SELECT * FROM va_folders WHERE owner=? AND id=?',[u,f]))[0];if(!x)fail(404,'Папка не найдена');return x;};
 const visibility=(v,root=false)=>{if(!modes.includes(v)||(root&&v==='inherit'))fail(400,'Некорректный доступ');return v;};
 const video=async(u,v)=>{const x=(await rows('SELECT * FROM va_videos WHERE owner=? AND id=?',[u,v]))[0];if(!x)fail(404,'Видео не найдено');return x;};
 const name=v=>{const n=clean(v);if(!n)fail(400,'Введите название');return n;};
 const table=t=>t==='folder'?'va_folders':t==='video'?'va_videos':fail(400,'Некорректный тип');
 const date=v=>{if(!v)return null;const d=new Date(v);return Number.isFinite(+d)?d.toISOString().slice(0,19).replace('T',' '):null;};
 // Explicit overrides take priority over inherited visibility; a shared folder
 // or archive does not reveal descendants with a more restrictive override.
 const context=async v=>{
  if(v.visibility!=='inherit')return v;
  let f=v.folder_id??v.parent_id;
  const seen=new Set();
  while(f){if(seen.has(f))fail(409,'Цикл папок');seen.add(f);const x=await folder(v.owner,f);if(x.visibility!=='inherit')return x;f=x.parent_id;}
  return account(v.owner);
 };
 const canRead=async(v,k)=>{const c=await context(v);return c?.visibility==='public'||(c?.visibility==='link'&&typeof k==='string'&&k.length===64&&k===c.share_token);};
 const publicVideo=v=>({id:v.id,name:v.name,bytes:v.bytes,mime:v.mime,uploaded_at:v.uploaded_at,recorded_at:v.recorded_at,duration_seconds:v.duration_seconds,folder_id:v.folder_id});
 app.get('/cinema/archive',...own(async(req,res,u)=>res.json({account:await account(u),folders:await rows('SELECT * FROM va_folders WHERE owner=? ORDER BY name',[u]),videos:await rows('SELECT * FROM va_videos WHERE owner=? ORDER BY uploaded_at DESC',[u])})));
 app.patch('/cinema/archive/settings',...own(async(req,res,u)=>{const v=visibility(req.body.visibility,true);await db.query('UPDATE va_accounts SET visibility=?,share_token=IF(?, ?, share_token) WHERE owner=?',[v,Boolean(req.body.rotate),token(),u]);res.json(await account(u));}));
 app.post('/cinema/archive/folders',...own(async(req,res,u)=>{const p=await folder(u,req.body.parent_id);const f=id();await db.query('INSERT INTO va_folders(id,owner,parent_id,name,share_token) VALUES(?,?,?,?,?)',[f,u,p?.id||null,name(req.body.name),token()]);res.status(201).json({id:f});}));
 const uploadSession=async(u,i)=>{if(!validId(i))fail(400,'Некорректная сессия');const x=(await rows('SELECT * FROM cinema_upload_sessions WHERE user_id=? AND upload_id=? AND expires_at>NOW()',[u,i]))[0];if(!x)fail(404,'Сессия истекла');return x;};
 app.get('/cinema/archive/upload-status/:id',...own(async(req,res,u)=>{
  const x=await uploadSession(u,req.params.id);
  const base=path.join('/var/lib/socialbird/cinema-chunks',x.upload_id);
  const received=[];const count=Number(x.total_chunks),chunkSize=Number(x.chunk_size),fileSize=Number(x.file_size);
  for(let i=0;i<count;i++){try{const stat=await fs.stat(path.join(base,i+'.part'));if(stat.size===Math.min(chunkSize,fileSize-i*chunkSize))received.push(i);}catch{}}
  res.json({uploadId:x.upload_id,chunkSize,totalChunks:count,fileSize,fileName:x.original_name,received});
 }));
 app.delete('/cinema/archive/upload-status/:id',...own(async(req,res,u)=>{
  const x=await uploadSession(u,req.params.id);
  await db.query('DELETE FROM cinema_upload_sessions WHERE upload_id=? AND user_id=?',[x.upload_id,u]);
  await fs.rm(path.join('/var/lib/socialbird/cinema-chunks',x.upload_id),{recursive:true,force:true});
  res.json({ok:true});
 }));
 app.post('/cinema/archive/videos',...own(async(req,res,u)=>{
  const f=await folder(u,req.body.folder_id);
  const media=String(req.body.mediaUrl||'').startsWith('/cinema/media/')?String(req.body.mediaUrl).slice(14):'';
  if(!cloud.isName(media)||!await cloud.ownsUrl('/cinema/media/'+media,u))fail(403,'Видео не принадлежит вам');
  const obj=await store.client.send(new store.HeadObjectCommand({Bucket:store.bucket,Key:'socialbird/cinema/v1/'+media}));
  if(!String(obj.ContentType||'').toLowerCase().startsWith('video/'))fail(400,'Допускаются только видео');
  const thumbnail=typeof req.body.thumbnail==='string'&&req.body.thumbnail.length<=100000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(req.body.thumbnail)?req.body.thumbnail:null;
  const duration=Number(req.body.duration_seconds);
  const v=id();await db.query('INSERT INTO va_videos(id,owner,folder_id,name,media_name,bytes,mime,recorded_at,duration_seconds,thumbnail,share_token) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[v,u,f?.id||null,name(req.body.name),media,Number(obj.ContentLength),obj.ContentType,date(req.body.recorded_at),Number.isFinite(duration)&&duration>0&&duration<2147483647?Math.round(duration):null,thumbnail,token()]);res.status(201).json({id:v});
 }));
 app.patch('/cinema/archive/:kind/:id',...own(async(req,res,u)=>{
  const t=table(req.params.kind);const x=t==='va_folders'?await folder(u,req.params.id):await video(u,req.params.id);
  if(!x)fail(404,'Не найдено');
  const v=req.body.visibility===undefined?x.visibility:visibility(req.body.visibility);
  await db.query('UPDATE '+t+' SET name=?,visibility=?,share_token=? WHERE owner=? AND id=?',[req.body.name===undefined?x.name:name(req.body.name),v,req.body.rotate?token():x.share_token,u,x.id]);res.json({ok:true});
 }));
 app.post('/cinema/archive/move',...own(async(req,res,u)=>{
  const f=await folder(u,req.body.folder_id);
  const ids=req.body.ids;if(!Array.isArray(ids)||!ids.length||ids.length>500||!ids.every(validId))fail(400,'Выберите до 500 видео');
  const unique=[...new Set(ids)];const placeholders=unique.map(()=>'?').join(',');
  const found=await rows('SELECT id FROM va_videos WHERE owner=? AND id IN ('+placeholders+')',[u,...unique]);
  if(found.length!==unique.length)fail(404,'Видео не найдены');
  await db.query('UPDATE va_videos SET folder_id=? WHERE owner=? AND id IN ('+placeholders+')',[f?.id||null,u,...unique]);res.json({ok:true});
 }));
 app.delete('/cinema/archive/folder/:id',...own(async(req,res,u)=>{
  const f=await folder(u,req.params.id);if(!f)fail(404,'Папка не найдена');
  const children=await rows('SELECT id FROM va_folders WHERE owner=? AND parent_id=? UNION ALL SELECT id FROM va_videos WHERE owner=? AND folder_id=?',[u,f.id,u,f.id]);
  if(children.length)fail(409,'Сначала переместите содержимое папки');
  await db.query('DELETE FROM va_folders WHERE owner=? AND id=?',[u,f.id]);res.json({ok:true});
 }));
 app.delete('/cinema/archive/video/:id',...own(async(req,res,u)=>{
  const v=await video(u,req.params.id);
  const used=await rows('SELECT id FROM cinema_rooms WHERE media_url=? LIMIT 1',['/cinema/media/'+v.media_name]);
  if(used.length)fail(409,'Видео используется в киносеансе');
  await store.deleteObject('socialbird/cinema/v1/'+v.media_name);
  await db.query('DELETE FROM va_videos WHERE owner=? AND id=?',[u,v.id]);res.json({ok:true});
 }));
 app.post('/cinema/archive/video/:id/ticket',...own(async(req,res,u)=>{
  const v=await video(u,req.params.id);res.json({ticket:jwt.sign({scope:'va-stream',vid:v.id,owner:String(u)},ticketSecret,{expiresIn:'2h'})});
 }));
 app.get('/cinema/archive/watch/:id',wrap(async(req,res)=>{
  const v=(await rows('SELECT * FROM va_videos WHERE id=?',[req.params.id]))[0];if(!v)fail(404,'Видео не найдено');
  let owner=false;try{const p=jwt.verify(String(req.query.ticket||''),ticketSecret);owner=p.scope==='va-stream'&&p.vid===v.id&&p.owner===String(v.owner);}catch{}
  if(!owner&&!await canRead(v,req.query.key))fail(404,'Видео недоступно');
  if(req.query.download==='1')res.set('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(v.name));
  return cloud.serve(req,res,v.media_name);
 }));
 app.get('/cinema/archive/shared/:kind/:id',wrap(async(req,res)=>{
  const kind=req.params.kind;const key=req.query.key;
  let owner,root,all;
  if(kind==='archive'){root=await account(req.params.id);owner=root?.owner;}
  else if(kind==='folder'){root=(await rows('SELECT * FROM va_folders WHERE id=?',[req.params.id]))[0];owner=root?.owner;}
  else if(kind==='video'){root=(await rows('SELECT * FROM va_videos WHERE id=?',[req.params.id]))[0];owner=root?.owner;}
  if(!root||!await canRead(root,key))fail(404,'Архив недоступен');
  all=await rows('SELECT * FROM va_videos WHERE owner=?',[owner]);
  if(kind==='video')all=all.filter(v=>v.id===root.id);
  if(kind==='folder'){const folders=await rows('SELECT id,parent_id FROM va_folders WHERE owner=?',[owner]);const allowed=new Set([root.id]);for(let i=0;i<folders.length;i++)for(const f of folders)if(allowed.has(f.parent_id))allowed.add(f.id);all=all.filter(v=>allowed.has(v.folder_id));}
  const out=[];for(const v of all)if(await canRead(v,key))out.push(publicVideo(v));
  if(req.query.format==='json')return res.json({name:root.name||'Видеоархив',videos:out});
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const title=esc(root.name||'Видеоархив');
  const cards=out.map(v=>{const url='/cinema/archive/watch/'+encodeURIComponent(v.id)+'?key='+encodeURIComponent(typeof key==='string'?key:'');return '<article><h2>'+esc(v.name)+'</h2><video controls preload="none" playsinline src="'+esc(url)+'"></video><p><a href="'+esc(url+'&download=1')+'">Скачать оригинал</a></p></article>';}).join('');
  res.set('Content-Security-Policy',"default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  res.set('Referrer-Policy','no-referrer');
  res.type('html').send('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+' — SocialBird</title><style>body{margin:0;background:#090e1b;color:#e9e9f4;font:16px system-ui}main{max-width:1100px;margin:auto;padding:24px}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:16px}article{background:#161c2b;border:1px solid #2e3549;border-radius:16px;padding:16px;overflow:hidden}h2{font-size:16px;overflow-wrap:anywhere}video{width:100%;aspect-ratio:16/9;background:#000;border-radius:10px}a{color:#ae9aff}</style><main><p>SocialBird · C-Party</p><h1>'+title+'</h1><section>'+ (cards||'<p>Нет доступных видеозаписей.</p>')+'</section></main></html>');
 }));
}
module.exports={registerVideoArchive};

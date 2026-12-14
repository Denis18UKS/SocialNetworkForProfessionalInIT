'use strict';
// GITUS_CPARTY_S3_V2. Reuse the deployed VideoArchive S3 client. Never spool video bytes to disk.
const crypto=require('node:crypto'),jwt=require('jsonwebtoken'),express=require('express');
const {createRequire}=require('node:module');
const {pipeline}=require('node:stream/promises');
const store=require('./video-store.cjs');
const PREFIX='socialbird/cparty/v2/', URL_PREFIX='/cinema/cparty/media/';
const CHUNK=8*1024*1024,MAX=16*1024*1024*1024;
const loaders=[require,createRequire('/usr/local/lib/socialbird-video/package.json'),createRequire('/opt/socialbird/current/backend/package.json'),createRequire('/opt/socialbird-video/sdk/package.json'),createRequire('/opt/socialbird-video/package.json'),createRequire('/usr/local/lib/socialbird-video/sdk/package.json')];
const load=name=>{for(const r of loaders){try{return r(name);}catch{}}return null;};
const cached=Object.keys(require.cache||{}).find(p=>p.includes('/@aws-sdk/client-s3/')&&p.endsWith('/index.js'));
if(cached)loaders.unshift(createRequire(cached));
const sdk=load('@aws-sdk/client-s3')||{};
const signer=load('@aws-sdk/s3-request-presigner')?.getSignedUrl;
const command=(name,params)=>{const C=store[name+'Command']||sdk[name+'Command'];if(typeof C!=='function')throw Error('Missing S3 command '+name);return new C(params);};
const send=(name,params)=>store.client.send(command(name,{Bucket:store.bucket,...params}));
function assertStore(){if(!store.client||!store.bucket)throw Error('Existing VideoArchive storage not available');for(const n of ['CreateMultipartUpload','UploadPart','ListParts','CompleteMultipartUpload','AbortMultipartUpload','HeadObject','GetObject'])command(n,{});}
const valid=id=>typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id);
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const mimeOf=(name,mime)=>{const ext=String(name).split('.').pop().toLowerCase();return ({mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',mkv:'video/x-matroska',mov:'video/quicktime',avi:'video/x-msvideo',ts:'video/mp2t',mpeg:'video/mpeg',mpg:'video/mpeg',ogv:'video/ogg'})[ext]||(/^video\/[a-z0-9.+-]+$/i.test(mime)?mime:null);};
const schemas=new WeakMap();
function schema(db){if(!schemas.has(db))schemas.set(db,db.query("CREATE TABLE IF NOT EXISTS cparty_s3_uploads (id CHAR(36) PRIMARY KEY, owner BIGINT NOT NULL, kind VARCHAR(12) NOT NULL, object_key VARCHAR(255) NOT NULL UNIQUE, multipart_id TEXT NULL, file_name VARCHAR(255) NOT NULL, bytes BIGINT UNSIGNED NOT NULL, mime VARCHAR(100) NOT NULL, part_size INT UNSIGNED NOT NULL, state VARCHAR(12) NOT NULL DEFAULT 'uploading', legacy_url VARCHAR(255) NULL UNIQUE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, touched_at DATETIME NOT NULL, expires_at DATETIME NOT NULL, INDEX(owner,kind,state), INDEX(expires_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4").catch(e=>{schemas.delete(db);throw e;}));return schemas.get(db);}
const expected=(r,i)=>Math.min(Number(r.part_size),Number(r.bytes)-i*Number(r.part_size));
const count=r=>Math.ceil(Number(r.bytes)/Number(r.part_size));
const result=r=>({complete:true,mediaUrl:URL_PREFIX+r.id,fileName:r.file_name,fileSize:Number(r.bytes),mimeType:r.mime,recompressed:false,storage:'s3'});
const get=async(db,id,uid,kind)=>{if(!valid(id))fail(404,'Загрузка не найдена.');const [[r]]=await db.query("SELECT * FROM cparty_s3_uploads WHERE id=? AND owner=? AND kind=? AND (state='ready' OR expires_at>NOW())",[id,uid,kind]);if(!r)fail(404,'Загрузка не найдена или истекла.');return r;};
const touch=(db,id)=>db.query("UPDATE cparty_s3_uploads SET touched_at=NOW(),expires_at=DATE_ADD(NOW(),INTERVAL 1 DAY) WHERE id=? AND state='uploading'",[id]);
async function parts(r){
 let all=[],marker;
 do{const p=await send('ListParts',{Key:r.object_key,UploadId:r.multipart_id,...(marker===undefined?{}:{PartNumberMarker:marker})});all.push(...(p.Parts||[]));if(!p.IsTruncated)break;const next=p.NextPartNumberMarker;if(next===undefined||next===marker)throw Error('Invalid multipart pagination');marker=next;}while(true);
 return all.filter(p=>Number.isSafeInteger(p.PartNumber)&&p.PartNumber>=1&&p.PartNumber<=count(r)&&Number(p.Size)===expected(r,p.PartNumber-1)&&p.ETag).sort((a,b)=>a.PartNumber-b.PartNumber);
}
const status=async r=>{
 if(r.state==='ready')return {uploadId:r.id,result:result(r)};
 let received;try{received=(await parts(r)).map(p=>p.PartNumber-1);}catch(e){if(e.name!=='NoSuchUpload'&&e.$metadata?.httpStatusCode!==404)throw e;const head=await send('HeadObject',{Key:r.object_key});if(Number(head.ContentLength)!==Number(r.bytes)||head.Metadata?.['cparty-id']!==r.id)throw e;received=Array.from({length:count(r)},(_,i)=>i);}
 return {uploadId:r.id,chunkSize:Number(r.part_size),totalChunks:count(r),fileSize:Number(r.bytes),receivedChunks:received,direct:Boolean(signer),storage:'s3'};
};
function registerUploads({app,db,auth,userId,admin=false}){
 assertStore();
 const kind=admin?'library':'room',root=admin?'/admin/desktop/cinema/uploads':'/cinema/cparty/uploads';
 const raw=express.raw({type:'application/octet-stream',limit:CHUNK+1024});
 const wrap=fn=>async(req,res)=>{try{
  await schema(db);res.set('Cache-Control','private, no-store');const uid=Number(userId(req));if(!Number.isSafeInteger(uid)||uid<1||req.user?.scope==='platform-guest'||req.platformGuest)fail(403,'Загрузка доступна зарегистрированным пользователям.');
  const [[u]]=await db.query('SELECT id,role,isBlocked FROM users WHERE id=?',[uid]);if(!u||u.isBlocked==='заблокирован'||admin&&u.role!=='admin'||!admin&&req.user?.scope==='admin-desktop')fail(403,'Доступ отозван.');
  await fn(req,res,uid,u);
 }catch(e){if(!e.status)console.error('CParty S3:',e.name,e.code||'');if(!res.headersSent)res.status(e.status||503).json({message:e.status?e.message:'ООХ временно недоступно. Повторите попытку.'});else res.destroy();}};
 app.post(root,auth,wrap(async(req,res,uid)=>{
  const size=Number(req.body?.fileSize),name=String(req.body?.fileName||'Видео').split(/[\\/]/).pop().slice(0,255),mime=mimeOf(name,String(req.body?.mimeType||''));
  if(!Number.isSafeInteger(size)||size<=0||size>MAX)fail(413,'Размер видео должен быть не более 16 ГиБ.');if(!mime)fail(400,'Выберите видеофайл.');
  const conn=await db.getConnection();let mp,key;
  try{
   await conn.beginTransaction();await conn.query('SELECT id FROM users WHERE id=? FOR UPDATE',[uid]);
   const [[n]]=await conn.query("SELECT COUNT(*) AS n FROM cparty_s3_uploads WHERE owner=? AND kind=? AND state='uploading' AND expires_at>NOW()",[uid,kind]);
   if(Number(n.n)>=3)fail(429,'Слишком много незавершённых загрузок. Возобновите предыдущую или отмените её.');
   const id=crypto.randomUUID();key=PREFIX+id;
   const created=await send('CreateMultipartUpload',{Key:key,ContentType:mime,Metadata:{'cparty-owner':String(uid),'cparty-id':id}});
   mp=created.UploadId;if(!mp)throw Error('S3 did not return upload id');
   await conn.query("INSERT INTO cparty_s3_uploads(id,owner,kind,object_key,multipart_id,file_name,bytes,mime,part_size,touched_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,NOW(),DATE_ADD(NOW(),INTERVAL 1 DAY))",[id,uid,kind,key,mp,name,size,mime,CHUNK]);await conn.commit();
   res.status(201).json({uploadId:id,chunkSize:CHUNK,totalChunks:Math.ceil(size/CHUNK),fileSize:size,receivedChunks:[],direct:Boolean(signer),storage:'s3'});
  }catch(e){await conn.rollback();if(mp)await send('AbortMultipartUpload',{Key:key,UploadId:mp}).catch(()=>{});throw e;}finally{conn.release();}
 }));
 app.get(root+'/:uploadId',auth,wrap(async(req,res,uid)=>res.json(await status(await get(db,req.params.uploadId,uid,kind)))));
 app.get(root+'/:uploadId/parts/:index/url',auth,wrap(async(req,res,uid)=>{
  const r=await get(db,req.params.uploadId,uid,kind),i=Number(req.params.index);
  if(r.state!=='uploading'||!Number.isInteger(i)||i<0||i>=count(r))fail(400,'Некорректная часть.');
  if(!signer)return res.json({direct:false});
  const url=await signer(store.client,command('UploadPart',{Bucket:store.bucket,Key:r.object_key,UploadId:r.multipart_id,PartNumber:i+1,ContentLength:expected(r,i)}),{expiresIn:900});
  await touch(db,r.id);res.json({direct:true,url});
 }));
 app.put(root+'/:uploadId/chunks/:index',auth,raw,wrap(async(req,res,uid)=>{
  const r=await get(db,req.params.uploadId,uid,kind),i=Number(req.params.index);
  if(r.state!=='uploading'||!Number.isInteger(i)||i<0||i>=count(r)||!Buffer.isBuffer(req.body)||req.body.length!==expected(r,i))fail(400,'Некорректный размер части.');
  // A bounded 8 MiB RAM buffer, never a local file.
  await send('UploadPart',{Key:r.object_key,UploadId:r.multipart_id,PartNumber:i+1,ContentLength:req.body.length,Body:req.body});
  await touch(db,r.id);res.json({received:true,index:i});
 }));
 app.post(root+'/:uploadId/complete',auth,wrap(async(req,res,uid)=>{
  const conn=await db.getConnection();const lock='cparty:'+req.params.uploadId;
  let locked=false;
  try{
   if(!valid(req.params.uploadId))fail(404,'Загрузка не найдена.');
   const [[l]]=await conn.query('SELECT GET_LOCK(?,5) AS ok',[lock]);if(Number(l.ok)!==1)fail(409,'Загрузка завершается. Повторите запрос.');locked=true;
   const r=await get(db,req.params.uploadId,uid,kind);if(r.state==='ready')return res.json(result(r));
   let head;try{head=await send('HeadObject',{Key:r.object_key});}catch(e){if(e.$metadata?.httpStatusCode!==404&&e.name!=='NotFound'&&e.name!=='NoSuchKey')throw e;}
   if(!head){const uploaded=await parts(r);if(uploaded.length!==count(r))fail(409,'Загружены не все части. Продолжите передачу.');
    await send('CompleteMultipartUpload',{Key:r.object_key,UploadId:r.multipart_id,MultipartUpload:{Parts:uploaded.map(p=>({PartNumber:p.PartNumber,ETag:p.ETag}))}});
    head=await send('HeadObject',{Key:r.object_key});
   }
   if(Number(head.ContentLength)!==Number(r.bytes)||head.Metadata?.['cparty-id']!==r.id)fail(409,'Не совпадает размер или идентификатор объекта S3.');
   await db.query("UPDATE cparty_s3_uploads SET state='ready',multipart_id=NULL,touched_at=NOW() WHERE id=?",[r.id]);res.json(result(r));
  }finally{if(locked)await conn.query('SELECT RELEASE_LOCK(?)',[lock]).catch(()=>{});conn.release();}
 }));
 app.delete(root+'/:uploadId',auth,wrap(async(req,res,uid)=>{
  const r=await get(db,req.params.uploadId,uid,kind);if(r.state!=='uploading')fail(409,'Готовое видео не удаляется через отмену загрузки.');
  await send('AbortMultipartUpload',{Key:r.object_key,UploadId:r.multipart_id});await db.query("DELETE FROM cparty_s3_uploads WHERE id=? AND state='uploading'",[r.id]);res.json({ok:true});
 }));
 if(admin)app.post(root+'/:uploadId/keepalive',auth,wrap(async(req,res,uid,u)=>{
  const r=await get(db,req.params.uploadId,uid,kind);if(r.state!=='uploading')fail(409,'Загрузка завершена.');
  const received=await parts(r);
  const recent=received.some(p=>{const age=Date.now()-new Date(p.LastModified).getTime();return age>=-60000&&age<3600000;});
  if(!recent)fail(409,'Нет активной передачи за последний час.');
  await touch(db,r.id);
  const token=jwt.sign({id:uid,role:'admin',scope:'admin-desktop'},String(process.env.JWT_SECRET),{expiresIn:'12h'});
  res.json({token,expiresInSeconds:43200});
 }));
}
// Check custom uploads by ownership; VA URLs continue through the existing VA checks.
async function ownsUrl(db,url,uid){
 if(!String(url||'').startsWith(URL_PREFIX))return null;
 await schema(db);const id=String(url).slice(URL_PREFIX.length);if(!valid(id))return false;
 const [[r]]=await db.query("SELECT id FROM cparty_s3_uploads WHERE id=? AND owner=? AND kind='room' AND state='ready'",[id,uid]);return Boolean(r);
}
async function resolve(db,url){await schema(db);const value=String(url||'');if(value.startsWith(URL_PREFIX)){const id=value.slice(URL_PREFIX.length);if(!valid(id))return null;const [[r]]=await db.query("SELECT * FROM cparty_s3_uploads WHERE id=? AND state='ready'",[id]);return r||null;}
 if(/^\/cinema\/media\/[a-zA-Z0-9._-]+$/.test(value)){const [[r]]=await db.query("SELECT * FROM cparty_s3_uploads WHERE legacy_url=? AND state='ready'",[value]);return r||null;}return null;}
async function serveMedia(req,res,db,mediaUrl){
 const row=await resolve(db,mediaUrl);
 if(!row){if(String(mediaUrl||'').startsWith(URL_PREFIX)){res.sendStatus(404);return true;}return false;}
 // Keep the existing room/member/guest authorization and revocation active.
 // Stream ranges from S3 without local copies or exposing private signed URLs.
 res.set('Cache-Control','private, no-store');res.set('Referrer-Policy','no-referrer');
 const range=req.headers.range;
 if(range&&!/^bytes=\d*-\d*$/.test(range)){res.status(416).set('Content-Range','bytes */'+row.bytes).end();return true;}
 try{
  const object=await send('GetObject',{Key:row.object_key,...(range?{Range:range}:{})});
  res.once('close',()=>object.Body?.destroy?.());
  res.status(object.ContentRange?206:200);res.set('Accept-Ranges','bytes');res.set('Content-Type',object.ContentType||row.mime);if(object.ContentLength!==undefined)res.set('Content-Length',String(object.ContentLength));if(object.ContentRange)res.set('Content-Range',object.ContentRange);
  await pipeline(object.Body,res);return true;
 }catch(e){if(!res.headersSent)res.status(e.$metadata?.httpStatusCode===416?416:503).end();else res.destroy();return true;}
}
module.exports={registerUploads,ownsUrl,serveMedia,schema,send,assertStore,valid,expected,mimeOf,PREFIX,URL_PREFIX,CHUNK,directAvailable:Boolean(signer)};

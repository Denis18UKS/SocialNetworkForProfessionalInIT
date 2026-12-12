'use strict';
const crypto=require('node:crypto');
const jwt=require('jsonwebtoken');
const fs=require('node:fs');
const {createRequire}=require('node:module');
const digest=v=>crypto.createHash('sha256').update(String(v)).digest('hex');
const validKey=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const validRoom=v=>Number.isSafeInteger(Number(v))&&Number(v)>0;
const guestSecret=()=>crypto.createHmac('sha256',process.env.JWT_SECRET||'').update('cparty-room-stream-v1').digest('hex');
const memberTicket=(room,user)=>jwt.sign({scope:'cparty-stream',room:String(room.id),uid:String(user),inv:digest(room.invite_token),exp:(Math.floor(Date.now()/3600000)+12)*3600},guestSecret(),{noTimestamp:true});
const guestStreamTicket=(r,g)=>jwt.sign({scope:'cparty-guest-stream',room:String(r.id),gid:g.id,inv:digest(r.invite_token),exp:(Math.floor(Date.now()/3600000)+2)*3600},guestSecret(),{noTimestamp:true});
const same=(a,b)=>validKey(a)&&validKey(b)&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const guestHash=req=>{const t=String(req.headers.authorization||'').match(/^Guest ([a-f0-9]{64})$/);return t?digest(t[1]):null;};
const settingsSql='SELECT allow_guests,guest_chat,guest_voice FROM cinema_guest_settings WHERE room_id=?';
const defaults={allow_guests:0,guest_chat:0,guest_voice:0};
const activeStreams=new Map();
let schemaPromise;
function ensureGuestSchema(db){
 return schemaPromise||=(async()=>{
  await db.query("CREATE TABLE IF NOT EXISTS cinema_guest_settings (room_id BIGINT UNSIGNED PRIMARY KEY, allow_guests TINYINT NOT NULL DEFAULT 0, guest_chat TINYINT NOT NULL DEFAULT 0, guest_voice TINYINT NOT NULL DEFAULT 0)");
  await db.query("CREATE TABLE IF NOT EXISTS cinema_guest_sessions (id CHAR(36) PRIMARY KEY, room_id BIGINT UNSIGNED NOT NULL, token_hash CHAR(64) NOT NULL UNIQUE, invite_hash CHAR(64) NOT NULL, device_hash CHAR(64) NOT NULL, blocked TINYINT NOT NULL DEFAULT 0, display_name VARCHAR(50) NOT NULL, revoked TINYINT NOT NULL DEFAULT 0, expires_at DATETIME NOT NULL, last_seen DATETIME NOT NULL, INDEX(room_id,revoked,expires_at))");
  await db.query("CREATE TABLE IF NOT EXISTS cinema_guest_message_authors (message_id BIGINT UNSIGNED PRIMARY KEY, guest_id CHAR(36) NOT NULL, display_name VARCHAR(50) NOT NULL)");
 })().catch(e=>{schemaPromise=null;throw e;});
}
async function settings(db,id){return (await db.query(settingsSql,[id]))[0][0]||defaults;}
async function setGuestSettings(db,id,body){
 await ensureGuestSchema(db);
 const allow=body.allowGuests===true,chat=allow&&body.guestChat===true,voice=allow&&body.guestVoice===true;
 await db.query('INSERT INTO cinema_guest_settings(room_id,allow_guests,guest_chat,guest_voice) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE allow_guests=VALUES(allow_guests),guest_chat=VALUES(guest_chat),guest_voice=VALUES(guest_voice)',[id,+allow,+chat,+voice]);
 return {allow_guests:+allow,guest_chat:+chat,guest_voice:+voice};
}
async function getGuest(db,room,hash){
 if(!hash||!room||!Number(room.is_active))return null;
 const [rows]=await db.query('SELECT g.* FROM cinema_guest_sessions g JOIN cinema_guest_settings s ON s.room_id=g.room_id WHERE g.room_id=? AND g.token_hash=? AND g.invite_hash=? AND g.revoked=0 AND g.expires_at>NOW() AND s.allow_guests=1 LIMIT 1',[room.id,hash,digest(room.invite_token)]);
 return rows[0]||null;
}
function stopStreams(room,id){
 for(const [key,items] of activeStreams){if(!key.startsWith(String(room)+':')||(id&&key!==room+':'+id))continue;for(const res of items)res.destroy();activeStreams.delete(key);}
}
async function authorizeStream(db,room,req,res){
 // Only a scoped registered viewer ticket or an active guest session may stream.
 if(!process.env.JWT_SECRET)return false;
 const ticket=typeof req.query.viewer==='string'?req.query.viewer:'';
 if(ticket&&ticket.length<2048){
  try{const p=jwt.verify(ticket,guestSecret(),{algorithms:['HS256']});if(p.scope==='cparty-stream'&&p.room===String(room.id)&&p.inv===digest(room.invite_token)&&/^\d+$/.test(p.uid))return true;}catch{}
 }
 const guestTicket=typeof req.query.guest==='string'?req.query.guest:'';
 if(!guestTicket||guestTicket.length>2048)return false;
 let p;try{p=jwt.verify(guestTicket,guestSecret(),{algorithms:['HS256']});}catch{return false;}
 if(p.scope!=='cparty-guest-stream'||p.room!==String(room.id)||p.inv!==digest(room.invite_token)||typeof p.gid!=='string')return false;
 await ensureGuestSchema(db);
 const [rows]=await db.query('SELECT g.id FROM cinema_guest_sessions g JOIN cinema_guest_settings s ON s.room_id=g.room_id WHERE g.id=? AND g.room_id=? AND g.invite_hash=? AND g.revoked=0 AND g.expires_at>NOW() AND s.allow_guests=1 LIMIT 1',[p.gid,room.id,p.inv]);
 const g=rows[0];if(!g)return false;
 const key=room.id+':'+g.id;
 if(!activeStreams.has(key))activeStreams.set(key,new Set());
 const entries=activeStreams.get(key);
 if(entries.size>=8)return false;
 entries.add(res);res.once('close',()=>{entries.delete(res);if(!entries.size&&activeStreams.get(key)===entries)activeStreams.delete(key);});
 return true;
}
function registerGuestRooms({app,db,auth,getUserId,ensureSchema,loadRoomForViewer}){
 const wrap=fn=>async(req,res)=>{try{res.set('Cache-Control','no-store');res.set('Referrer-Policy','no-referrer');await ensureSchema();await ensureGuestSchema(db);await fn(req,res);}catch(e){if(!e.status)console.error('C-Party guests:',e.message);if(!res.headersSent)res.status(e.status||503).json({message:e.status?e.message:'Сервис гостевого доступа временно недоступен.'});else res.destroy();}};
 const room=async id=>{if(!validRoom(id))fail(404,'Комната не найдена.');const [rows]=await db.query('SELECT r.*,u.username AS owner_username FROM cinema_rooms r LEFT JOIN users u ON u.id=r.owner_id WHERE r.id=? AND r.is_active=1 LIMIT 1',[Number(id)]);if(!rows.length)fail(404,'Комната не найдена или завершена.');return rows[0];};
 const owner=async req=>{const r=await room(req.params.id);if(Number(r.owner_id)!==getUserId(req)||req.user?.scope==='admin-desktop')fail(403,'Только владелец комнаты.');return r;};
 const guest=async req=>{const r=await room(req.params.id);const g=await getGuest(db,r,guestHash(req));if(!g)fail(403,'Гостевой доступ закрыт или истёк.');return {r,g,s:await settings(db,r.id)};};
 const joinRate=new Map(),messageRate=new Map();
 function rate(map,key,limit,ms){const now=Date.now();if(map.size>5000)for(const [k,v] of map)if(v.until<=now)map.delete(k);if(map.size>10000)fail(429,'Попробуйте позже.');const old=map.get(key);const n=old&&old.until>now?old:{count:0,until:now+ms};if(n.count>=limit)fail(429,'Слишком много запросов.');n.count++;map.set(key,n);}
 let lk;
 function voiceService(){if(!lk){const cfg=JSON.parse(fs.readFileSync('/etc/socialbird-livekit/credentials.json','utf8'));const sdk=createRequire('/opt/socialbird-livekit/sdk/package.json')('livekit-server-sdk');lk={cfg,sdk,service:new sdk.RoomServiceClient(cfg.internalUrl,cfg.key,cfg.secret)};}return lk;}
 const voiceRoom=r=>'cparty-voice-'+r.id;
 async function disconnectGuest(r,id){try{await voiceService().service.removeParticipant(voiceRoom(r),'guest-'+id);}catch(e){if(!/not found|does not exist/i.test(e.message))console.warn('C-Party voice removal:',e.message);}}
 async function issueVoice(r,identity,name){const {cfg,sdk}=voiceService();const at=new sdk.AccessToken(cfg.key,cfg.secret,{identity,name,ttl:60});at.addGrant({roomJoin:true,room:voiceRoom(r),canPublish:true,canSubscribe:true,canPublishData:false,canPublishSources:[sdk.TrackSource.MICROPHONE]});return {serverUrl:cfg.publicUrl,token:await at.toJwt()};}
 app.get('/cinema/rooms/:id/guest-info',wrap(async(req,res)=>{
  const r=await room(req.params.id);if(!same(req.query.invite,r.invite_token))fail(404,'Нужна действительная ссылка-приглашение.');
  const s=await settings(db,r.id);res.json({roomName:r.room_name,allowGuests:!!Number(s.allow_guests)});
 }));
 app.post('/cinema/rooms/:id/guest-join',wrap(async(req,res)=>{
  rate(joinRate,String(req.ip)+':'+req.params.id,12,60000);
  const r=await room(req.params.id);if(!same(req.body?.invite,r.invite_token)||!Number((await settings(db,r.id)).allow_guests))fail(403,'Гостевой вход отключён или приглашение недействительно.');
  if(!validKey(req.body?.device))fail(400,'Не удалось определить гостевой сеанс.');
  const deviceHash=digest(req.body.device);
  const [blocked]=await db.query('SELECT id FROM cinema_guest_sessions WHERE room_id=? AND device_hash=? AND blocked=1 LIMIT 1',[r.id,deviceHash]);if(blocked.length)fail(403,'Владелец заблокировал этот гостевой доступ.');
  const name=String(req.body?.name||'').trim().replace(/[\x00-\x1f\x7f]/g,'').slice(0,50);if(!name)fail(400,'Укажите имя.');
  const [[count]]=await db.query('SELECT COUNT(*) AS n FROM cinema_guest_sessions WHERE room_id=? AND revoked=0 AND expires_at>NOW() AND last_seen>DATE_SUB(NOW(),INTERVAL 2 MINUTE)',[r.id]);if(Number(count.n)>=50)fail(409,'Лимит гостей комнаты достигнут.');
  const token=crypto.randomBytes(32).toString('hex'),id=crypto.randomUUID();
  await db.query('INSERT INTO cinema_guest_sessions(id,room_id,token_hash,invite_hash,device_hash,display_name,expires_at,last_seen) VALUES(?,?,?,?,?,?,DATE_ADD(NOW(),INTERVAL 12 HOUR),NOW())',[id,r.id,digest(token),digest(r.invite_token),deviceHash,name]);
  res.status(201).json({token,id,name});
 }));
 app.get('/cinema/rooms/:id/guest-state',wrap(async(req,res)=>{
  const {r,g,s}=await guest(req);
  if(Date.now()-new Date(g.last_seen).getTime()>15000)await db.query('UPDATE cinema_guest_sessions SET last_seen=NOW() WHERE id=?',[g.id]);
  const elapsed=r.playback_state==='playing'?Math.max(0,(Date.now()-new Date(r.playback_updated_at).getTime())/1000):0;
  res.json({id:r.id,room_name:r.room_name,owner_username:r.owner_username,episode_id:r.episode_id,media_version:digest([r.source_type,r.title_id,r.episode_id,r.media_url,r.current_playlist_item_id].join('|')),stream_ticket:guestStreamTicket(r,g),playback_state:r.playback_state,effective_position:Number(r.playback_position||0)+elapsed,chat_enabled:!!Number(r.chat_enabled)&&!!Number(s.guest_chat),voice_enabled:!!Number(s.guest_voice)});
 }));
 app.get('/cinema/rooms/:id/guest-messages',wrap(async(req,res)=>{
  const {r,s}=await guest(req);if(!Number(r.chat_enabled)||!Number(s.guest_chat))fail(403,'Чат для гостей отключён.');
  const after=Math.max(0,Math.floor(Number(req.query.after)||0));
  const [rows]=await db.query("SELECT m.id,m.message,m.created_at,COALESCE(CONCAT(g.display_name,' (гость)'),u.username,'Пользователь') AS username FROM cinema_room_messages m LEFT JOIN users u ON u.id=m.user_id LEFT JOIN cinema_guest_message_authors g ON g.message_id=m.id WHERE m.room_id=? AND m.id>? ORDER BY m.id ASC LIMIT 300",[r.id,after]);res.json(rows);
 }));
 app.post('/cinema/rooms/:id/guest-messages',wrap(async(req,res)=>{
  const {r,g,s}=await guest(req);if(!Number(r.chat_enabled)||!Number(s.guest_chat))fail(403,'Чат для гостей отключён.');
  rate(messageRate,g.id,8,10000);
  const message=String(req.body?.message||'').trim().slice(0,2000);if(!message)fail(400,'Сообщение пустое.');
  const conn=await db.getConnection();try{await conn.beginTransaction();const [m]=await conn.query('INSERT INTO cinema_room_messages(room_id,user_id,message) VALUES(?,0,?)',[r.id,message]);await conn.query('INSERT INTO cinema_guest_message_authors(message_id,guest_id,display_name) VALUES(?,?,?)',[m.insertId,g.id,g.display_name]);await conn.commit();res.status(201).json({id:m.insertId});}catch(e){await conn.rollback();throw e;}finally{conn.release();}
 }));
 app.get('/cinema/rooms/:id/guest-settings',auth,wrap(async(req,res)=>{
  const r=await owner(req);const s=await settings(db,r.id);const [guests]=await db.query('SELECT id,display_name,last_seen,blocked FROM cinema_guest_sessions WHERE room_id=? AND (blocked=1 OR (revoked=0 AND expires_at>NOW() AND last_seen>DATE_SUB(NOW(),INTERVAL 2 MINUTE))) ORDER BY last_seen DESC LIMIT 100',[r.id]);res.json({...s,guests});
 }));
 app.patch('/cinema/rooms/:id/guest-settings',auth,wrap(async(req,res)=>{
  const r=await owner(req);const s=await setGuestSettings(db,r.id,req.body||{});
  if(!s.allow_guests){await db.query('UPDATE cinema_guest_sessions SET revoked=1 WHERE room_id=?',[r.id]);stopStreams(r.id);}
  if(!s.allow_guests||!s.guest_voice){const [rows]=await db.query('SELECT id FROM cinema_guest_sessions WHERE room_id=? AND expires_at>NOW()',[r.id]);await Promise.allSettled(rows.map(g=>disconnectGuest(r,g.id)));}
  res.json(s);
 }));
 app.delete('/cinema/rooms/:id/guests/:guestId',auth,wrap(async(req,res)=>{
  const r=await owner(req);const [result]=await db.query('UPDATE cinema_guest_sessions SET revoked=1 WHERE room_id=? AND id=?',[r.id,req.params.guestId]);if(!result.affectedRows)fail(404,'Гость не найден.');stopStreams(r.id,req.params.guestId);await disconnectGuest(r,req.params.guestId);res.json({ok:true});
 }));
 app.post('/cinema/rooms/:id/guests/:guestId/block',auth,wrap(async(req,res)=>{
  const r=await owner(req);const [rows]=await db.query('SELECT device_hash FROM cinema_guest_sessions WHERE room_id=? AND id=?',[r.id,req.params.guestId]);if(!rows.length)fail(404,'Гость не найден.');
  const device=rows[0].device_hash;
  if(req.body?.blocked===false){await db.query('UPDATE cinema_guest_sessions SET blocked=0 WHERE room_id=? AND device_hash=?',[r.id,device]);return res.json({ok:true});}
  const [sessions]=await db.query('SELECT id FROM cinema_guest_sessions WHERE room_id=? AND device_hash=? AND revoked=0',[r.id,device]);
  await db.query('UPDATE cinema_guest_sessions SET revoked=1,blocked=1 WHERE room_id=? AND device_hash=?',[r.id,device]);
  for(const g of sessions){stopStreams(r.id,g.id);await disconnectGuest(r,g.id);}
  res.json({ok:true});
 }));
 app.post('/cinema/rooms/:id/guest-leave',wrap(async(req,res)=>{
  const {r,g}=await guest(req);await db.query('UPDATE cinema_guest_sessions SET revoked=1 WHERE id=?',[g.id]);stopStreams(r.id,g.id);await disconnectGuest(r,g.id);res.json({ok:true});
 }));
 app.post('/cinema/rooms/:id/guest-voice',wrap(async(req,res)=>{
  const {r,g,s}=await guest(req);if(!Number(s.guest_voice))fail(403,'Голосовая связь для гостей отключена.');rate(messageRate,'voice:'+g.id,3,30000);res.json(await issueVoice(r,'guest-'+g.id,g.display_name+' (гость)'));
 }));
 app.post('/cinema/rooms/:id/member-voice',auth,wrap(async(req,res)=>{
  const u=getUserId(req);if(!u||req.user?.scope==='admin-desktop')fail(403,'Требуется обычный аккаунт.');
  const result=await loadRoomForViewer(Number(req.params.id),u,req.body?.invite);if(result.error)fail(result.error,'Нет доступа к комнате.');
  const [users]=await db.query('SELECT username,isBlocked FROM users WHERE id=? LIMIT 1',[u]);if(!users.length||users[0].isBlocked==='заблокирован')fail(403,'Аккаунт недоступен.');
  rate(messageRate,'membervoice:'+u,3,30000);res.json(await issueVoice(result.room,'member-'+u,users[0].username));
 }));
 async function closeRoom(r){await db.query('UPDATE cinema_guest_sessions SET revoked=1 WHERE room_id=?',[r.id]);stopStreams(r.id);try{await voiceService().service.deleteRoom(voiceRoom(r));}catch(e){if(!/not found|does not exist/i.test(e.message))console.warn('C-Party voice close:',e.message);}}
 return {closeRoom};
}
module.exports={ensureGuestSchema,setGuestSettings,settings,registerGuestRooms,memberTicket,authorizeStream};

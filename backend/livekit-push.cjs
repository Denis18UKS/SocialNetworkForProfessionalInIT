'use strict';
// GITUS_LIVEKIT_PUSH_V1 - uses the platform push transport; LiveKit remains authoritative.
const fs=require('node:fs'),crypto=require('node:crypto'),jwt=require('jsonwebtoken');
const {createRequire}=require('node:module');
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/i.test(s);
function register({app,db,verifyToken,nativeDispatch,webPush:injected,config:injectedConfig}){
 const config=injectedConfig||JSON.parse(fs.readFileSync('/etc/socialbird-livekit/push.json','utf8'));
 const web=injected||createRequire('/opt/socialbird-livekit/push/package.json')('web-push');
 web.setVapidDetails('mailto:admin@socialbird.ru',config.publicKey,config.privateKey);
 const secret=String(config.actionSecret||'');if(secret.length<64)throw Error('LiveKit push action secret missing');
 const ready=db.query("CREATE TABLE IF NOT EXISTS livekit_web_push (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,user_id BIGINT NOT NULL,endpoint_hash CHAR(64) NOT NULL UNIQUE,subscription JSON NOT NULL,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,INDEX(user_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
 ready.catch(e=>console.error('LiveKit push schema:',e.message));
 const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
 const wrap=fn=>async(req,res)=>{try{await ready;res.set('Cache-Control','no-store');await fn(req,res);}catch(e){if(!res.headersSent)res.status(e.status||503).json({message:e.status?e.message:'Сервис уведомлений временно недоступен.'});if(!e.status)console.warn('LiveKit push:',e.message);}};
 const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
 // GITUS_GUEST_CALL_PUSH_V2: revalidate guest lifetime at delivery and ticket use, not only subscription.
 const accountAllowed=async uid=>{
  const [[u]]=await db.query('SELECT id,isBlocked FROM users WHERE id=?',[uid]);
  if(!u||u.isBlocked==='заблокирован')return false;
  const [rows]=await db.query("SELECT g.revoked,g.converted,g.expires,i.revoked AS invite_revoked,i.expires AS invite_expires,u.role FROM sb_guest_accounts g LEFT JOIN sb_guest_invites i ON i.id=g.invite_id JOIN users u ON u.id=g.user_id WHERE g.user_id=?",[uid]);
  const g=rows[0];return !g||Number(g.converted)===1||(!Number(g.revoked)&&g.invite_revoked!==null&&!Number(g.invite_revoked)&&g.role==='user'&&Math.min(Number(g.expires),Number(g.invite_expires))>Math.floor(Date.now()/1000));
 };
 const user=async req=>{const uid=Number(req.user?.id);if(!Number.isSafeInteger(uid)||uid<1||req.user?.scope==='admin-desktop')fail(403,'Требуется действующая сессия.');if((req.user?.scope==='platform-guest'||req.platformGuest)&&Number(req.platformGuest?.user_id)!==uid)fail(403,'Гостевая сессия не проверена.');if(!await accountAllowed(uid))fail(403,'Доступ отозван.');return uid;};
 // Restrict outgoing destinations to known HTTPS browser push services, never arbitrary client URLs.
 function validate(s){
  if(!s||typeof s.endpoint!=='string'||s.endpoint.length>2048||!s.keys)fail(400,'Некорректная подписка.');
  let u;try{u=new URL(s.endpoint);}catch{fail(400,'Некорректная подписка.');}
  const h=u.hostname.toLowerCase(),allowed=h==='fcm.googleapis.com'||h==='updates.push.services.mozilla.com'||h.endsWith('.push.services.mozilla.com')||h==='web.push.apple.com'||h.endsWith('.push.apple.com')||h.endsWith('.notify.windows.com');
  if(!allowed||u.protocol!=='https:'||u.port||u.username||u.password||u.hash)fail(400,'Push-провайдер не поддерживается.');
  const p=s.keys.p256dh,a=s.keys.auth;
  if(typeof p!=='string'||typeof a!=='string'||!/^[A-Za-z0-9_-]+={0,2}$/.test(p)||!/^[A-Za-z0-9_-]+={0,2}$/.test(a)||Buffer.from(p,'base64url').length!==65||Buffer.from(a,'base64url').length!==16)fail(400,'Некорректные ключи подписки.');
  return {endpoint:u.href,keys:{p256dh:p,auth:a}};
 }
 app.get('/livekit/push/public-key',(_req,res)=>res.json({publicKey:config.publicKey}));
 app.post('/livekit/push/subscribe',verifyToken,wrap(async(req,res)=>{
  const uid=await user(req),sub=validate(req.body?.subscription);
  await db.query('INSERT INTO livekit_web_push(user_id,endpoint_hash,subscription) VALUES(?,?,?) ON DUPLICATE KEY UPDATE user_id=VALUES(user_id),subscription=VALUES(subscription),updated_at=NOW()',[uid,hash(sub.endpoint),JSON.stringify(sub)]);
  res.json({ok:true});
 }));
 app.delete('/livekit/push/subscribe',verifyToken,wrap(async(req,res)=>{const uid=await user(req),endpoint=String(req.body?.endpoint||'');if(endpoint.length>2048)fail(400,'Некорректная подписка.');await db.query('DELETE FROM livekit_web_push WHERE user_id=? AND endpoint_hash=?',[uid,hash(endpoint)]);res.json({ok:true});}));
 let decline=async()=>false;
 app.post('/livekit/push/decline',wrap(async(req,res)=>{
  const ticket=String(req.body?.ticket||'');if(ticket.length>2048)fail(400,'Некорректный запрос.');
  let p;try{p=jwt.verify(ticket,secret,{algorithms:['HS256'],audience:'sb-livekit-push-decline'});}catch{fail(403,'Приглашение истекло.');}
  if(!validId(p.callId)||!Number.isSafeInteger(p.uid)||p.uid<1)fail(403,'Некорректное приглашение.');
  if(!await accountAllowed(p.uid))fail(403,'Доступ отозван.');
  res.json({ok:await decline(p.callId,p.uid)});
 }));
 app.post('/livekit/push/native-decline',verifyToken,wrap(async(req,res)=>{
  const uid=await user(req),id=String(req.body?.callId||'');if(!validId(id))fail(400,'Некорректный звонок.');
  res.json({ok:await decline(id,uid)});
 }));
 // Serialize notifications per call so an end event cannot overtake the corresponding invite.
 const queues=new Map();
 function dispatch(type,c,targets){
  const before=queues.get(c.id)||Promise.resolve();
  const task=before.catch(()=>{}).then(async()=>{
   await ready;
   const expiresAt=c.created+60000,invite=type==='CALL_INVITE';
   if(invite&&Date.now()>=expiresAt)return;
   const candidates=[...new Set(targets.map(Number))].filter(id=>Number.isSafeInteger(id)&&id>0&&id!==c.host);
   const checks=await Promise.all(candidates.map(accountAllowed));
   const ids=candidates.filter((_,i)=>checks[i]);
   if(!ids.length)return;
   const callerName=String(c.participants.find(p=>p.id===c.host)?.username||'SocialBird').slice(0,80);
   const native={type,data:{livekit:true,callId:c.id,expiresAt,senderId:c.host,targetIds:ids,mode:c.mode,chatId:c.chatId,callKind:c.kind,callerName,title:c.title}};
   const nativeJob=Promise.resolve().then(()=>nativeDispatch?.(native)).catch(e=>console.warn('Native call push:',e.message));
   const [rows]=await db.query('SELECT id,user_id,subscription FROM livekit_web_push WHERE user_id IN (?)',[ids]);
   const webJobs=rows.map(async row=>{
    try{
     if(invite&&Date.now()>=expiresAt)return;
     const sub=validate(typeof row.subscription==='string'?JSON.parse(row.subscription):row.subscription);
     const data={type:invite?'sb-livekit-invite':'sb-livekit-end',callId:c.id,expiresAt,title:callerName+' звонит',body:c.kind==='video'?'Входящий видеозвонок':'Входящий голосовой звонок'};
     if(invite)data.declineTicket=jwt.sign({callId:c.id,uid:Number(row.user_id),aud:'sb-livekit-push-decline',exp:Math.ceil(expiresAt/1000)},secret,{algorithm:'HS256'});
     await web.sendNotification(sub,JSON.stringify(data),{TTL:invite?Math.max(0,Math.floor((expiresAt-Date.now())/1000)):60,urgency:'high',timeout:8000});
    }catch(e){if([404,410].includes(e.statusCode))await db.query('DELETE FROM livekit_web_push WHERE id=?',[row.id]);else console.warn('Web call push:',e.statusCode||e.name);}
   });
   await Promise.allSettled([nativeJob,...webJobs]);
  });
  queues.set(c.id,task);task.finally(()=>{if(queues.get(c.id)===task)queues.delete(c.id);}).catch(()=>{});
  return task;
 }
 return {dispatch,setDecline:fn=>{decline=fn;}};
}
module.exports={register};

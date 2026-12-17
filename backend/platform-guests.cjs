'use strict';
const crypto=require('node:crypto');
const jwt=require('jsonwebtoken');
const hash=v=>crypto.createHash('sha256').update(String(v)).digest('hex');
const hmac=v=>crypto.createHmac('sha256',process.env.JWT_SECRET).update(String(v)).digest('hex');
const now=()=>Math.floor(Date.now()/1000);
const random=()=>crypto.randomBytes(32).toString('hex');
const key=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>Number.isSafeInteger(Number(v))&&Number(v)>0;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const integer=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const nick=v=>typeof v==='string'?v.normalize('NFKC').trim():'';
const proxyShared=req=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(String(req.ip||''));
const githubName=v=>typeof v==='string'?v.trim():'';
const publicGithub=v=>/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/.test(v)&&!v.includes('--');
const guestTag=n=>'guest'+n.toLowerCase();
const validNick=n=>/^[a-zA-Z0-9_]{2,27}$/.test(n);
const limits={requestPerMinute:180,messagesPerMinute:20,messagesPerDay:150,friendsPerDay:5,forumPerDay:5,callsPerHour:5,uploadBytes:5*1024*1024,uploadDailyBytes:20*1024*1024};
const READ=/^\/(?:profile(?:\/repositories)?|users(?:\/[^/]+)?|friends|friend-requests|chats(?:\/\d+)?|messages\/\d+|group-chats(?:\/\d+\/(?:members|messages))?|blacklist(?:\/\d+\/status)?|relationship\/[^/]+|privacy\/check\/[^/]+|chat-folders|forums(?:\/\d+(?:\/answers)?)?|answers\/\d+\/comments|posts|news|hackathons|notification-sounds|livekit\/(?:status|inbox)|cinema\/(?:library(?:\/\d+)?|people\/\d+|rooms(?:\/\d+(?:\/messages)?)?)|github\/repos\/[^/]+(?:\/[^/]+(?:\/(?:branches|commits|contents(?:\/.*)?|download))?)?|repositories\/[^/]+|guest\/me)\/?$/i;
function createPlatformGuests({app,db,bcrypt,transporter,axios,wss}){
 let schema;
 const ensure=()=>schema||=(async()=>{
  await db.query("CREATE TABLE IF NOT EXISTS sb_guest_invites(id CHAR(36) PRIMARY KEY, token_hash CHAR(64) NOT NULL UNIQUE, label VARCHAR(100) NOT NULL, creator_id BIGINT UNSIGNED NOT NULL, expires BIGINT UNSIGNED NOT NULL, session_seconds INT UNSIGNED NOT NULL, max_uses INT UNSIGNED NOT NULL, used INT UNSIGNED NOT NULL DEFAULT 0, revoked TINYINT NOT NULL DEFAULT 0, created BIGINT UNSIGNED NOT NULL) ENGINE=InnoDB");
  await db.query("CREATE TABLE IF NOT EXISTS sb_guest_accounts(user_id BIGINT UNSIGNED PRIMARY KEY, invite_id CHAR(36) NOT NULL, sid_hash CHAR(64) NOT NULL, nickname VARCHAR(64) NOT NULL, github_name VARCHAR(39) NULL, expires BIGINT UNSIGNED NOT NULL, revoked TINYINT NOT NULL DEFAULT 0, converted TINYINT NOT NULL DEFAULT 0, created BIGINT UNSIGNED NOT NULL, repo_json MEDIUMTEXT NULL, repo_checked BIGINT UNSIGNED NOT NULL DEFAULT 0, INDEX(invite_id), INDEX(expires)) ENGINE=InnoDB");
  await db.query("CREATE TABLE IF NOT EXISTS sb_guest_rate(bucket CHAR(64) PRIMARY KEY, amount BIGINT UNSIGNED NOT NULL, expires BIGINT UNSIGNED NOT NULL, INDEX(expires)) ENGINE=InnoDB");
  await db.query("CREATE TABLE IF NOT EXISTS sb_guest_upgrade(user_id BIGINT UNSIGNED PRIMARY KEY, challenge CHAR(36) NOT NULL, email VARCHAR(254) NOT NULL, username VARCHAR(100) NOT NULL, password_hash VARCHAR(255) NOT NULL, code_hash CHAR(64) NOT NULL, expires BIGINT UNSIGNED NOT NULL, attempts INT NOT NULL DEFAULT 0) ENGINE=InnoDB");
 })().catch(e=>{schema=null;throw e;});
 const wrap=fn=>async(req,res,next)=>{try{res.set('Cache-Control','private, no-store');res.set('Referrer-Policy','no-referrer');await ensure();await fn(req,res,next);}catch(e){if(!e.status)console.error('Platform guest:',e.message);if(!res.headersSent)res.status(e.status||503).json({message:e.status?e.message:'Гостевой доступ временно недоступен.'});else next(e);}};
 async function rate(subject,category,window,maximum,cost=1){
  const t=now(),end=(Math.floor(t/window)+1)*window,bucket=hmac('guest-rate:'+subject+':'+category+':'+end);
  await db.query('INSERT INTO sb_guest_rate(bucket,amount,expires) VALUES(?,?,?) ON DUPLICATE KEY UPDATE amount=amount+VALUES(amount)',[bucket,cost,end]);
  const [[r]]=await db.query('SELECT amount FROM sb_guest_rate WHERE bucket=?',[bucket]);
  if(Number(r.amount)>maximum)fail(429,'Лимит гостевого доступа. Попробуйте позже.');
 }
 async function guestRecord(uid,conn=db,withRepos=false){
  await ensure();
  const [rows]=await conn.query('SELECT g.user_id,g.invite_id,g.sid_hash,g.nickname,g.github_name,g.expires,g.revoked,g.converted,g.repo_checked'+(withRepos?',g.repo_json':'')+',i.revoked AS invite_revoked,i.expires AS invite_expires,u.isBlocked,u.role FROM sb_guest_accounts g JOIN sb_guest_invites i ON i.id=g.invite_id LEFT JOIN users u ON u.id=g.user_id WHERE g.user_id=? LIMIT 1',[uid]);
  return rows[0]||null;
 }
 function current(g){return !!g&&!Number(g.revoked)&&!Number(g.converted)&&!Number(g.invite_revoked)&&Number(g.expires)>now()&&Number(g.invite_expires)>now()&&g.isBlocked!=='заблокирован'&&g.role==='user';}
 async function active(decoded){
  if(decoded?.scope!=='platform-guest'||decoded.role!=='guest'||!id(decoded.id)||!key(decoded.sid)||!Number.isFinite(decoded.exp)||decoded.exp<=now())return null;
  const g=await guestRecord(Number(decoded.id));
  return current(g)&&g.sid_hash===hash(decoded.sid)?g:null;
 }
 async function canUseAccount(uid){
  const g=await guestRecord(uid);
  return !g||Number(g.converted)===1||current(g);
 }
 async function isGuestAccount(uid){const g=await guestRecord(uid);return !!g&&!Number(g.converted);}
 const friend=async(a,b)=>{
  if(!id(b)||Number(a)===Number(b))return false;
  const [rows]=await db.query("SELECT 1 FROM friends WHERE status='accepted' AND ((user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)) LIMIT 1",[a,b,b,a]);
  return rows.length>0;
 };
 function decode(req,identifyExpired=false){
  const token=String(req.headers.authorization||'').replace(/^Bearer\s+/i,'').trim();
  if(!token)return null;
  try{return jwt.verify(token,process.env.JWT_SECRET,{algorithms:['HS256'],ignoreExpiration:identifyExpired});}catch{return null;}
 }
 async function admin(req){
  const p=decode(req);
  if(!p||p.scope!=='admin-desktop'||p.role!=='admin'||!id(p.id))fail(403,'Требуется защищённая сессия администратора.');
  const [[u]]=await db.query('SELECT id,role,isBlocked FROM users WHERE id=? LIMIT 1',[p.id]);
  if(!u||u.role!=='admin'||u.isBlocked==='заблокирован'||await isGuestAccount(u.id))fail(403,'Доступ запрещён.');
  return Number(u.id);
 }
 async function checkRoom(req,uid,path){
  const m=/^\/cinema\/rooms\/(\d+)(\/messages)?$/i.exec(path);
  if(!m)return;
  // A platform invitation never overrides a cinema owner's guest permission.
  const [rows]=await db.query('SELECT r.invite_token,r.is_active,s.allow_guests,s.guest_chat FROM cinema_rooms r LEFT JOIN cinema_guest_settings s ON s.room_id=r.id WHERE r.id=?',[Number(m[1])]);
  const r=rows[0],invite=req.query.invite||req.body?.invite;
  if(!r||!Number(r.is_active)||!Number(r.allow_guests)||!key(invite)||invite!==r.invite_token||m[2]&&!Number(r.guest_chat))fail(403,'Владелец комнаты не разрешил гостевой доступ по этому приглашению.');
 }
 async function gate(req,res,next){
  if(req.method==='OPTIONS')return next();
  const p=decode(req,true);
  if(p?.scope!=='platform-guest')return next();
  try{
   const g=await active(p);
   if(!g)fail(401,'Гостевая сессия истекла или отозвана.');
   req.platformGuest=g;
   const path=req.path.replace(/\/+$/,'')||'/', method=req.method,uid=Number(p.id);
   await rate(uid,'api',60,limits.requestPerMinute);
   if((method==='GET'&&path==='/guest/me')||(method==='POST'&&['/guest/leave','/guest/upgrade/start','/guest/upgrade/confirm','/guest/repair'].includes(path)))return next();
   if(await repairNeeded(g))fail(409,'Исправьте конфликт гостевого имени в настройках сессии.');
   // GITUS_GUEST_CHAT_ACTIONS_V1: preserve guest limits for new message actions.
   if(method==='POST'&&['/chat-actions/receipts/ack','/chat-actions/receipts/list','/chat-actions/reactions/list'].includes(path)){await rate(uid,'chat-state',60,90);return next();}
   if(method==='GET'&&(path==='/chat-actions/reaction-library'||/^\/chat-actions\/reaction-image\/\d+$/.test(path)))return next();
   if(method==='POST'&&path==='/chat-actions/reactions/set'){await rate(uid,'chat-reactions',60,30);await rate(uid,'chat-reactions-day',86400,300);return next();}
   if(method==='POST'&&path==='/chat-actions/edit'){const m=req.body?.message;if(typeof m!=='string'||m.length>2000||/@(?:everyone|all)\b/i.test(m))fail(400,'Гостям доступны сообщения до 2000 символов без массовых упоминаний.');await rate(uid,'message-minute',60,limits.messagesPerMinute);await rate(uid,'message-day',86400,limits.messagesPerDay);return next();}
   // GITUS_HIDE_DIALOG_GUEST_V1
   if((method==='GET'||method==='POST')&&path==='/chat-actions/hidden-dialogs'){await rate(uid,'dialog-visibility',60,30);return next();}
   // GITUS_CHAT_LANGUAGE_GUEST
   if(method==='POST'&&['/chat-actions/translate-message','/chat-actions/transcribe-voice','/chat-actions/voice-waveform'].includes(path)){await rate(uid,'chat-language',60,90);return next();}
   // GITUS_GUEST_CALL_PUSH_V2: only active, rate-limited invitation sessions reach these handlers.
   if(method==='GET'&&['/livekit/push/public-key','/native-push/status'].includes(path))return next();
   if((method==='POST'||method==='DELETE')&&['/livekit/push/subscribe','/native-push/register'].includes(path)){await rate(uid,'call-push-subscription',60,12);return next();}
   if(method==='POST'&&path==='/livekit/push/native-decline'){await rate(uid,'call-push-action',60,30);return next();}
   if(method==='GET'||method==='HEAD'){
    if(path!=='/friend-requests/outgoing'&&!READ.test(path))fail(403,'Этот раздел недоступен гостям.');
    await checkRoom(req,uid,path);
    if(/^\/users\/[^/]+$/i.test(path)){
     const json=res.json.bind(res);res.json=data=>{if(data?.user){const {email,...user}=data.user;return json({...data,user});}return json(data);};
    }
    return next();
   }
   if(method==='POST'&&(path==='/messages'||/^\/group-chats\/\d+\/messages$/.test(path)||/^\/cinema\/rooms\/\d+\/messages$/.test(path))){
    const m=req.body?.message;
    if(typeof m!=='string'||!m.trim()||m.length>2000||/@(?:everyone|all)\b/i.test(m))fail(400,'Гостям доступны сообщения до 2000 символов без массовых упоминаний.');
    await rate(uid,'message-minute',60,limits.messagesPerMinute);await rate(uid,'message-day',86400,limits.messagesPerDay);await rate('invite:'+g.invite_id,'messages',60,300);
    await checkRoom(req,uid,path);return next();
   }
   if(method==='POST'&&path==='/chats'){
    if(!await friend(uid,req.body?.userId2))fail(403,'Гость может начать личный чат после принятия заявки в друзья.');
    await rate(uid,'chats',86400,10);return next();
   }
   if(method==='POST'&&path==='/add-friend'){if(!id(req.body?.friendId)||Number(req.body.friendId)===uid)fail(400,'Некорректный пользователь.');await rate(uid,'friends',86400,limits.friendsPerDay);return next();}
   if(method==='PATCH'&&/^\/friend-requests\/(?:accept|reject)\/\d+$/.test(path)){await rate(uid,'friend-actions',86400,20);return next();}
   // GITUS_COMMUNITY_ACTIONS_V1
   if(method==='DELETE'&&(/^\/friends\/\d+$/.test(path)||/^\/friend-requests\/cancel\/\d+$/.test(path))){return next();}
   if(method==='DELETE'&&(/^\/forums\/\d+\/answers\/\d+$/.test(path)||/^\/answers\/\d+\/comments\/\d+$/.test(path))){return next();}
   if(method==='POST'&&(/^\/forums(?:\/\d+\/answers)?$/.test(path)||/^\/answers\/\d+\/comments$/.test(path))){await rate(uid,'forum',86400,limits.forumPerDay);if(JSON.stringify(req.body||{}).length>12000)fail(413,'Публикация слишком длинная.');return next();}
   if(method==='POST'&&path==='/livekit/calls'){
    const targets=req.body?.targetIds;
    if(!Array.isArray(targets)||targets.length>5||!targets.length)fail(400,'Гостевой звонок: до пяти приглашённых участников.');
    if(req.body?.mode==='private'&&!await friend(uid,targets[0]))fail(403,'Личный звонок гостя доступен только друзьям.');
    await rate(uid,'calls',3600,limits.callsPerHour);return next();
   }
   if(method==='POST'&&/^\/livekit\/calls\/[a-f0-9-]{36}\/(?:accept|leave)$/.test(path))return next();
   if(method==='POST'&&(path==='/messages/upload'||/^\/group-chats\/\d+\/upload$/.test(path))){
    const bytes=Number(req.headers['content-length']);
    if(!Number.isSafeInteger(bytes)||bytes<1||bytes>limits.uploadBytes||req.headers['transfer-encoding']||!/^multipart\/form-data\b/i.test(String(req.headers['content-type']||'')))fail(413,'Гостевая загрузка ограничена 5 МиБ на запрос.');
    await rate(uid,'upload-bytes',86400,limits.uploadDailyBytes,bytes);await rate(uid,'upload-count',86400,10);
    return next();
   }
   if(method==='PUT'&&path==='/profile/repositories/visibility')fail(403,'Гостевой GitHub-профиль является ознакомительным.');
   if((method==='POST'||method==='DELETE')&&/^\/blacklist\/\d+$/.test(path))return next();
   fail(403,'Действие недоступно для гостевой сессии.');
  }catch(e){if(!e.status)console.error('Guest guard:',e.message);res.set('Cache-Control','no-store');res.status(e.status||503).json({message:e.status?e.message:'Не удалось проверить гостевой доступ.'});}
 }
 // Serialize guest identity claims across invitations and existing guest repairs.
 async function identityLock(conn,fn){
  const [[r]]=await conn.query("SELECT GET_LOCK('sb_guest_identity_v2',10) AS acquired");
  if(Number(r.acquired)!==1)fail(503,'Повторите попытку.');
  try{return await fn();}finally{await conn.query("SELECT RELEASE_LOCK('sb_guest_identity_v2')");}
 }
 async function conflicts(conn,n,gh,uid=0){
  const [names]=await conn.query("SELECT u.id FROM users u LEFT JOIN sb_guest_accounts g ON g.user_id=u.id AND g.converted=0 WHERE u.id<>? AND (LOWER(u.username) IN (LOWER(?),LOWER(?)) OR LOWER(u.user_tag) IN (LOWER(?),LOWER(?)) OR LOWER(g.nickname)=LOWER(?)) LIMIT 1",[uid,n,n+' (гость)',n,guestTag(n),n]);
  if(names.length)return 'Никнейм уже занят. Выберите другой.';
  if(gh){
   const [git]=await conn.query("SELECT u.id FROM users u LEFT JOIN sb_guest_accounts g ON g.user_id=u.id AND g.converted=0 WHERE u.id<>? AND (LOWER(u.github_username)=LOWER(?) OR LOWER(g.github_name)=LOWER(?)) LIMIT 1",[uid,gh,gh]);
   if(git.length)return 'Этот GitHub username уже используется.';
  }
  return null;
 }
 async function verifyGithub(gh){
  if(!gh)return;
  try{const {data}=await axios.get('https://api.github.com/users/'+encodeURIComponent(gh),{headers:{Accept:'application/vnd.github+json','User-Agent':'SocialBird-Guest'},timeout:8000});if(!data?.login||data.login.toLowerCase()!==gh.toLowerCase()||data.type!=='User')fail(400,'GitHub аккаунт не найден.');}
  catch(e){if(e.status)throw e;if(e.response?.status===404)fail(400,'GitHub аккаунт не найден.');fail(503,'Не удалось проверить GitHub. Попробуйте позже или оставьте поле пустым.');}
 }
 async function repairNeeded(g){
  return !validNick(g.nickname)||!!await conflicts(db,g.nickname,g.github_name,g.user_id);
 }
 async function publicRepos(g,refresh){
  if(!g.github_name)return [];
  let old=[];try{old=JSON.parse(g.repo_json||'[]');if(!Array.isArray(old))old=[];}catch{}
  if(!refresh||Number(g.repo_checked)>now()-600)return old;
  // Reserve the refresh slot before going to GitHub; unauthenticated public API only.
  const [lock]=await db.query('UPDATE sb_guest_accounts SET repo_checked=? WHERE user_id=? AND repo_checked<=?',[now(),g.user_id,now()-600]);
  if(!lock.affectedRows)return old;
  try{
   const result=[];
   for(let page=1;page<=3;page++){
    const {data}=await axios.get('https://api.github.com/users/'+encodeURIComponent(g.github_name)+'/repos',{params:{per_page:100,page,sort:'updated'},headers:{Accept:'application/vnd.github+json','User-Agent':'SocialBird-Guest'},timeout:8000});
    if(!Array.isArray(data))break;
    result.push(...data.filter(x=>x.private===false&&typeof x.html_url==='string'&&x.html_url.startsWith('https://github.com/')&&x.id).map(x=>({externalId:String(x.id),name:String(x.name),html_url:x.html_url,language:x.language||null,stargazers_count:Number(x.stargazers_count||0),forks_count:Number(x.forks_count||0),provider:'github',guestPreview:true})));
    if(data.length<100)break;
   }
   await db.query('UPDATE sb_guest_accounts SET repo_json=? WHERE user_id=?',[JSON.stringify(result),g.user_id]);return result;
  }catch{return old;}
 }
 async function profile(profile,viewer){
  const g=await guestRecord(profile.id,db,true);if(!g||Number(g.converted))return null;
  if(!current(g)&&Number(viewer)!==Number(profile.id))fail(404,'Гостевой профиль недоступен.');
  const self=Number(viewer)===Number(profile.id);
  const needsRepair=await repairNeeded(g);
  const repos=needsRepair?[]:await publicRepos(g,self);
  const {email,...user}=profile;
  return {user:{...user,username:needsRepair?'Гость (требуется смена ника)':g.nickname+' (гость)',user_tag:needsRepair?null:guestTag(g.nickname),avatar:null,guest:true,guest_github_username:needsRepair?null:g.github_name,github_username:null,gitlab_username:null},repositories:repos,githubRepositories:repos,gitlabRepositories:[],guest:self?{expiresAt:Number(g.expires),limits}:undefined};
 }
 function routes(){
  // GITUS_GUEST_HISTORY_V1
  require('./guest-history.cjs').createGuestHistory({app,db,admin,wrap,transporter,disconnect});
  app.post('/guest/invite/check',wrap(async(req,res)=>{
   await rate('ip:'+req.ip,'invite-check',60,proxyShared(req)?300:40);
   if(!key(req.body?.token))fail(404,'Приглашение недействительно.');
   const [[i]]=await db.query('SELECT label,expires,session_seconds,max_uses,used,revoked FROM sb_guest_invites WHERE token_hash=?',[hash(req.body?.token)]);
   if(!i||Number(i.revoked)||Number(i.expires)<=now()||Number(i.used)>=Number(i.max_uses))fail(404,'Приглашение истекло, отозвано или исчерпано.');
   res.json({label:i.label,expiresAt:Number(i.expires),sessionSeconds:Number(i.session_seconds)});
  }));
  app.post('/guest/activate',wrap(async(req,res)=>{
   if(req.body?.acceptRules!==true)fail(400,'Подтвердите правила использования платформы.');
   await rate('ip:'+req.ip,'activate',3600,proxyShared(req)?300:12);await rate('all','activate',60,30);
   const token=req.body?.token,n=nick(req.body?.nickname),gh=githubName(req.body?.github);
   if(!key(token)||!validNick(n)||gh&&!publicGithub(gh))fail(400,'Ник: 2–32 символа. GitHub username необязателен.');
   const [[candidate]]=await db.query('SELECT id FROM sb_guest_invites WHERE token_hash=? AND revoked=0 AND expires>? AND used<max_uses',[hash(token),now()]);
   if(!candidate)fail(404,'Приглашение недействительно.');
   await rate('invite:'+candidate.id,'activate',60,30);
   const conflict=await conflicts(db,n,gh);if(conflict)fail(409,conflict);await verifyGithub(gh);
   const sid=random(),suffix=crypto.randomBytes(16).toString('hex'),username=n+' (гость)',email='g-'+suffix+'@guest.invalid';
   const password=await bcrypt.hash(random(),10);
   const conn=await db.getConnection();let uid,expires;
   try{await identityLock(conn,async()=>{
    await conn.beginTransaction();
    const conflict=await conflicts(conn,n,gh);if(conflict)fail(409,conflict);
    const [[i]]=await conn.query('SELECT * FROM sb_guest_invites WHERE id=? FOR UPDATE',[candidate.id]);
    if(!i||Number(i.revoked)||Number(i.expires)<=now()||Number(i.used)>=Number(i.max_uses))fail(404,'Приглашение недействительно.');
    expires=Math.min(Number(i.expires),now()+Number(i.session_seconds));
    const [u]=await conn.query("INSERT INTO users(username,email,password,role,github_username,gitlab_username,user_tag,avatar) VALUES(?,?,?,'user',NULL,NULL,?, '/uploads/avatar-default.png')",[username,email,password,guestTag(n)]);
    uid=Number(u.insertId);
    await conn.query('INSERT INTO sb_guest_accounts(user_id,invite_id,sid_hash,nickname,github_name,expires,created) VALUES(?,?,?,?,?,?,?)',[uid,i.id,hash(sid),n,gh||null,expires,now()]);
    await conn.query('UPDATE sb_guest_invites SET used=used+1 WHERE id=?',[i.id]);
    await conn.commit();
   });}catch(e){await conn.rollback();throw e;}finally{conn.release();}
   const jwtToken=jwt.sign({id:uid,username,role:'guest',scope:'platform-guest',sid,exp:expires},process.env.JWT_SECRET,{algorithm:'HS256'});
   res.status(201).json({token:jwtToken,user:{id:uid,username,role:'guest'},expiresAt:expires});
  }));
  app.get('/guest/me',wrap(async(req,res)=>{
   const p=decode(req),g=await active(p);if(!g)fail(401,'Сессия истекла.');
   res.json({nickname:g.nickname,github:g.github_name,expiresAt:Number(g.expires),limits,needsRepair:await repairNeeded(g)});
  }));
  app.post('/guest/repair',wrap(async(req,res)=>{
   const p=decode(req),g=await active(p);if(!g)fail(401,'Сессия истекла.');
   await rate(g.user_id,'identity-repair',3600,10);
   const n=nick(req.body?.nickname),gh=githubName(req.body?.github);
   if(!validNick(n)||gh&&!publicGithub(gh))fail(400,'Ник: 2–27 символов, латиница, цифры и _.');
   const conflict=await conflicts(db,n,gh,g.user_id);if(conflict)fail(409,conflict);await verifyGithub(gh);
   const conn=await db.getConnection();
   try{await identityLock(conn,async()=>{
    await conn.beginTransaction();
    const row=await guestRecord(g.user_id,conn);if(!current(row)||row.sid_hash!==hash(p.sid))fail(401,'Сессия истекла.');
    const conflict=await conflicts(conn,n,gh,g.user_id);if(conflict)fail(409,conflict);
    await conn.query('UPDATE users SET username=?,user_tag=?,avatar=NULL WHERE id=?',[n+' (гость)',guestTag(n),g.user_id]);
    await conn.query('UPDATE sb_guest_accounts SET nickname=?,github_name=?,repo_json=NULL,repo_checked=0 WHERE user_id=?',[n,gh||null,g.user_id]);
    await conn.commit();
   });}catch(e){await conn.rollback();throw e;}finally{conn.release();}
   disconnect(g.user_id);
   const token=jwt.sign({id:g.user_id,username:n+' (гость)',role:'guest',scope:'platform-guest',sid:p.sid,exp:p.exp},process.env.JWT_SECRET,{algorithm:'HS256'});
   res.json({ok:true,token});
  }));
  app.post('/guest/leave',wrap(async(req,res)=>{
   const p=decode(req),g=await active(p);if(!g)fail(401,'Сессия истекла.');
   await db.query('UPDATE sb_guest_accounts SET revoked=1 WHERE user_id=?',[g.user_id]);disconnect(g.user_id);res.json({ok:true});
  }));
  app.post('/guest/upgrade/start',wrap(async(req,res)=>{
   const g=await active(decode(req));if(!g)fail(401,'Сессия истекла.');
   if(!transporter)fail(503,'Подтверждение почты недоступно.');
   await rate(g.user_id,'upgrade',3600,3);
   const email=String(req.body?.email||'').trim().toLowerCase(),username=nick(req.body?.username),password=req.body?.password;
   if(!/^[^\s@]{1,64}@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email)||email.length>254||email.endsWith('.invalid')||username.length<2||username.length>64||!/^[\p{L}\p{N}_. -]+$/u.test(username)||typeof password!=='string'||password.length<8||Buffer.byteLength(password)>72)fail(400,'Проверьте имя, почту и пароль (8–72 байта).');
   await rate('email:'+email,'upgrade',3600,3);
   const [exists]=await db.query('SELECT id FROM users WHERE LOWER(email)=? OR username=? LIMIT 1',[email,username]);if(exists.length)fail(409,'Имя или адрес уже используется.');
   const challenge=crypto.randomUUID(),code=String(crypto.randomInt(100000,1000000)),passwordHash=await bcrypt.hash(password,12);
   await db.query('INSERT INTO sb_guest_upgrade(user_id,challenge,email,username,password_hash,code_hash,expires,attempts) VALUES(?,?,?,?,?,?,?,0) ON DUPLICATE KEY UPDATE challenge=VALUES(challenge),email=VALUES(email),username=VALUES(username),password_hash=VALUES(password_hash),code_hash=VALUES(code_hash),expires=VALUES(expires),attempts=0',[g.user_id,challenge,email,username,passwordHash,hmac(challenge+':'+code),now()+600]);
   await transporter.sendMail({from:process.env.SMTP_FROM||process.env.SMTP_USER,to:email,subject:'SocialBird: подтверждение нового аккаунта',text:'Код подтверждения: '+code+'. Действует 10 минут. Если вы не запрашивали код, проигнорируйте письмо.'});
   res.json({challenge});
  }));
  app.post('/guest/upgrade/confirm',wrap(async(req,res)=>{
   const p=decode(req),g=await active(p);if(!g)fail(401,'Сессия истекла.');
   await rate(g.user_id,'upgrade-confirm',600,10);
   const challenge=String(req.body?.challenge||''),code=String(req.body?.code||'');
   if(!/^[a-f0-9-]{36}$/.test(challenge)||!/^\d{6}$/.test(code))fail(400,'Некорректный код.');
   const conn=await db.getConnection();let confirmed=false;
   try{
    await conn.beginTransaction();
    const [[a]]=await conn.query('SELECT * FROM sb_guest_accounts WHERE user_id=? FOR UPDATE',[g.user_id]);
    const [[i]]=await conn.query('SELECT revoked,expires FROM sb_guest_invites WHERE id=? FOR UPDATE',[g.invite_id]);
    const [[c]]=await conn.query('SELECT * FROM sb_guest_upgrade WHERE user_id=? FOR UPDATE',[g.user_id]);
    if(!a||Number(a.revoked)||Number(a.converted)||Number(a.expires)<=now()||a.sid_hash!==hash(p.sid)||!i||Number(i.revoked)||Number(i.expires)<=now()||!c||c.challenge!==challenge||Number(c.expires)<=now()||Number(c.attempts)>=5)fail(403,'Код или сессия недействительны.');
    if(c.code_hash!==hmac(challenge+':'+code)){
     await conn.query('UPDATE sb_guest_upgrade SET attempts=attempts+1 WHERE user_id=?',[g.user_id]);await conn.commit();return res.status(400).json({message:'Неверный код.'});
    }
    const [exists]=await conn.query('SELECT id FROM users WHERE id<>? AND (LOWER(email)=? OR username=?) LIMIT 1',[g.user_id,c.email,c.username]);if(exists.length)fail(409,'Имя или адрес уже используется.');
    const [u]=await conn.query("UPDATE users SET email=?,username=?,password=?,role='user' WHERE id=? AND role='user' AND (isBlocked IS NULL OR isBlocked<>'заблокирован')",[c.email,c.username,c.password_hash,g.user_id]);if(!u.affectedRows)fail(403,'Аккаунт недоступен.');
    await conn.query('UPDATE sb_guest_accounts SET converted=1,revoked=1 WHERE user_id=?',[g.user_id]);await conn.query('DELETE FROM sb_guest_upgrade WHERE user_id=?',[g.user_id]);await conn.commit();confirmed=true;
   }catch(e){await conn.rollback();throw e;}finally{conn.release();}
   if(confirmed){disconnect(g.user_id);res.json({ok:true});}
  }));
  app.get('/admin/desktop/guest-invites',wrap(async(req,res)=>{
   await admin(req);
   const [invites]=await db.query('SELECT id,label,expires,session_seconds,max_uses,used,revoked,created FROM sb_guest_invites ORDER BY created DESC LIMIT 300');
   const [guests]=await db.query('SELECT g.user_id,g.nickname,g.github_name,g.invite_id,g.expires,g.revoked,g.converted,u.role,i.revoked AS invite_revoked,i.expires AS invite_expires,u.isBlocked FROM sb_guest_accounts g JOIN sb_guest_invites i ON i.id=g.invite_id JOIN users u ON u.id=g.user_id ORDER BY g.created DESC LIMIT 500');
   res.json({invites,guests:guests.map(g=>({...g,active:current(g)}))});
  }));
  app.post('/admin/desktop/guest-invites',wrap(async(req,res)=>{
   const creator=await admin(req),label=nick(req.body?.label),hours=Number(req.body?.hours),sessionHours=Number(req.body?.sessionHours),maxUses=Number(req.body?.maxUses);
   if(!label||label.length>100||!integer(hours,1,720)||!integer(sessionHours,1,hours)||!integer(maxUses,1,1000))fail(400,'Ссылка: 1–720 часов; сессия не дольше ссылки; 1–1000 активаций.');
   await rate(creator,'create-invite',3600,30);
   const token=random(),inviteId=crypto.randomUUID(),expires=now()+hours*3600;
   await db.query('INSERT INTO sb_guest_invites(id,token_hash,label,creator_id,expires,session_seconds,max_uses,created) VALUES(?,?,?,?,?,?,?,?)',[inviteId,hash(token),label,creator,expires,sessionHours*3600,maxUses,now()]);
   res.status(201).json({id:inviteId,url:'https://socialbird.ru/invite#'+token,expiresAt:expires});
  }));
  app.delete('/admin/desktop/guest-invites/:id',wrap(async(req,res)=>{
   await admin(req);const [r]=await db.query('UPDATE sb_guest_invites SET revoked=1 WHERE id=?',[req.params.id]);if(!r.affectedRows)fail(404,'Ссылка не найдена.');
   const [rows]=await db.query('SELECT user_id FROM sb_guest_accounts WHERE invite_id=? AND converted=0',[req.params.id]);for(const g of rows)disconnect(g.user_id);res.json({ok:true});
  }));
  app.delete('/admin/desktop/guest-accounts/:id',wrap(async(req,res)=>{
   await admin(req);if(!id(req.params.id))fail(400,'Некорректный ID.');
   const [r]=await db.query('UPDATE sb_guest_accounts SET revoked=1 WHERE user_id=? AND converted=0',[req.params.id]);if(!r.affectedRows)fail(404,'Гость не найден.');
   disconnect(req.params.id);res.json({ok:true});
  }));
 }
 function disconnect(uid){for(const ws of wss?.clients||[])if(Number(ws.userId)===Number(uid)&&ws.platformGuest)try{ws.close(4003,'Guest access ended');}catch{}}
 let cleaning=false;
 void ensure().then(async()=>{
  const [rows]=await db.query('SELECT user_id,nickname,github_name FROM sb_guest_accounts WHERE converted=0');
  for(const g of rows){
   if(await repairNeeded(g))continue;
   const conn=await db.getConnection();
   try{await identityLock(conn,async()=>{
    if(await conflicts(conn,g.nickname,g.github_name,g.user_id))return;
    await conn.query("UPDATE users SET username=?,user_tag=?,avatar=NULL WHERE id=? AND EXISTS (SELECT 1 FROM sb_guest_accounts WHERE user_id=? AND converted=0)",[g.nickname+' (гость)',guestTag(g.nickname),g.user_id,g.user_id]);
   });}finally{conn.release();}
  }
 }).catch(e=>console.error('Guest identity migration:',e.message));
 const timer=setInterval(async()=>{
  if(cleaning)return;cleaning=true;
  try{
   // Avoid creating tables merely for ordinary HTTP requests. Initialize once at startup.
   await ensure();
   await db.query('DELETE FROM sb_guest_rate WHERE expires<=? LIMIT 10000',[now()]);
   await db.query('DELETE FROM sb_guest_upgrade WHERE expires<=? LIMIT 1000',[now()]);
   for(const ws of wss?.clients||[])if(ws.platformGuest&&!await active(ws.platformGuest))try{ws.close(4003,'Guest access ended');}catch{}
  }catch(e){console.error('Guest cleanup:',e.message);}finally{cleaning=false;}
 },15000);timer.unref();
 return {ensure,gate,routes,active,canUseAccount,isGuestAccount,profile,limits};
}
module.exports={createPlatformGuests,limits,publicGithub};

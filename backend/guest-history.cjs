'use strict';
const crypto=require('node:crypto');
const {ensureReplySchema}=require('./chat-replies.cjs');
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const id=v=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<=0)fail(400,'Некорректный ID');return n;};
const digest=(text,secret=process.env.JWT_SECRET)=>crypto.createHmac('sha256',secret).update('socialbird-guest-history-v1\0').update(text).digest('hex');
const secureEqual=(a,b)=>typeof a==='string'&&typeof b==='string'&&/^[a-f0-9]{64}$/.test(a)&&/^[a-f0-9]{64}$/.test(b)&&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const pack=(payload,secret)=>{const body=JSON.stringify(payload);return {format:'socialbird.guest-history.v1',body,signature:digest(body,secret)};};
const unpack=(envelope,secret)=>{if(envelope?.format!=='socialbird.guest-history.v1'||typeof envelope.body!=='string'||Buffer.byteLength(envelope.body)>1400000||!secureEqual(envelope.signature,digest(envelope.body,secret)))fail(400,'Архив повреждён или слишком велик');const p=JSON.parse(envelope.body);if(p.version!==1||!Array.isArray(p.dialogs))fail(400,'Неизвестный формат архива');return p;};
const fields=['id','chat_id','group_chat_id','user_id','message','media','file_name','file_size','read','created_at','is_pinned','pinned_at','pinned_by','sticker_id','reply_to_id','forward_author','edited_at'];
const selectFields=row=>Object.fromEntries(fields.map(k=>[k,row[k]??null]));
const remapUser=(uid,source,target)=>Number(uid)===source?target:uid;
const tableInfo=scope=>scope==='personal'?{table:'messages',col:'chat_id',pins:'message_pins'}:scope==='group'?{table:'group_chat_messages',col:'group_chat_id',pins:'group_message_pins'}:fail(400,'Некорректный тип чата');
const createGuestHistory=({app,db,admin,wrap,transporter,disconnect=()=>{}})=>{
 let schema;
 const ensure=()=>{if(!schema){schema=(async()=>{
  await ensureReplySchema(db);
  for(const table of ['messages','group_chat_messages'])for(const [col,def] of [['forward_author','VARCHAR(255) NULL'],['edited_at','DATETIME NULL'],['sticker_id','BIGINT UNSIGNED NULL']]){
   const [rows]=await db.query('SHOW COLUMNS FROM '+table+' LIKE ?',[col]);
   if(!rows.length)try{await db.query('ALTER TABLE '+table+' ADD COLUMN '+col+' '+def);}catch(e){if(e.code!=='ER_DUP_FIELDNAME')throw e;}
  }
  await db.query("CREATE TABLE IF NOT EXISTS sb_guest_history_archives (id CHAR(36) PRIMARY KEY,guest_id BIGINT UNSIGNED NOT NULL,nickname VARCHAR(100) NOT NULL,body MEDIUMTEXT NOT NULL,signature CHAR(64) NOT NULL,dialog_count INT NOT NULL,message_count INT NOT NULL,finalized BOOLEAN NOT NULL DEFAULT FALSE,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,INDEX(guest_id,created_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
  const [finalizedColumns]=await db.query("SHOW COLUMNS FROM sb_guest_history_archives LIKE 'finalized'");
  if(!finalizedColumns.length)await db.query("ALTER TABLE sb_guest_history_archives ADD COLUMN finalized BOOLEAN NOT NULL DEFAULT FALSE");
  await db.query("CREATE TABLE IF NOT EXISTS sb_guest_history_removed (guest_id BIGINT UNSIGNED PRIMARY KEY,archive_id CHAR(36) NOT NULL,admin_id BIGINT UNSIGNED NOT NULL,reason VARCHAR(500) NOT NULL,removed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
  await db.query("CREATE TABLE IF NOT EXISTS sb_guest_history_targets (guest_id BIGINT UNSIGNED PRIMARY KEY,target_id BIGINT UNSIGNED NOT NULL,admin_id BIGINT UNSIGNED NOT NULL,reason VARCHAR(500) NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
  await db.query("CREATE TABLE IF NOT EXISTS sb_guest_history_mapping (guest_id BIGINT UNSIGNED NOT NULL,scope VARCHAR(8) NOT NULL,source_chat BIGINT UNSIGNED NOT NULL,source_message BIGINT UNSIGNED NOT NULL,target_chat BIGINT UNSIGNED NOT NULL,target_message BIGINT UNSIGNED NOT NULL,PRIMARY KEY(guest_id,scope,source_chat,source_message)) ENGINE=InnoDB");
  await db.query("CREATE TABLE IF NOT EXISTS sb_guest_history_audit (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,admin_id BIGINT UNSIGNED NOT NULL,guest_id BIGINT UNSIGNED NOT NULL,target_id BIGINT UNSIGNED NULL,action_name VARCHAR(32) NOT NULL,details_json TEXT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
 })();schema.catch(()=>schema=null);}return schema;};
 const audit=(conn,actor,guest,target,action,details)=>conn.query('INSERT INTO sb_guest_history_audit(admin_id,guest_id,target_id,action_name,details_json) VALUES(?,?,?,?,?)',[actor,guest,target,action,JSON.stringify(details||{})]);
 const getGuest=async(conn,guest)=>{const [[g]]=await conn.query('SELECT g.user_id,g.nickname,g.converted,g.revoked,g.expires,i.revoked AS invite_revoked,i.expires AS invite_expires FROM sb_guest_accounts g JOIN sb_guest_invites i ON i.id=g.invite_id WHERE g.user_id=?',[guest]);return g;};
 const ended=g=>!g||Number(g.revoked)||Number(g.invite_revoked)||Number(g.expires)<=Date.now()/1000||Number(g.invite_expires)<=Date.now()/1000;
 const hasTable=async(conn,table)=>{const [rows]=await conn.query('SHOW TABLES LIKE ?',[table]);return rows.length>0;};
 const collectMetadata=async(conn,scope,chat,rows)=>{
  const ids=rows.map(m=>m.id);if(!ids.length)return {};
  const out={pins:[],reactions:[],receipts:[]},info=tableInfo(scope);
  if(await hasTable(conn,info.pins)){const [p]=await conn.query('SELECT user_id,message_id,created_at FROM '+info.pins+' WHERE message_id IN (?)',[ids]);out.pins=p;}
  for(const [key,table,columns] of [['reactions','chat_message_reactions','message_id,user_id,reaction_key,created_at'],['receipts','chat_message_receipts','message_id,user_id,delivered_at,read_at']])if(await hasTable(conn,table)){const [p]=await conn.query('SELECT '+columns+' FROM '+table+' WHERE scope=? AND chat_id=? AND message_id IN (?)',[scope,chat,ids]);out[key]=p;}
  return out;
 };

 // Account-owned data: never migrate authentication, tokens, roles or group privileges.
 const authoredTables=[['forums','user_id'],['forum_answers','user_id'],['forum_answer_comments','user_id'],['posts','author_id']];
 const collectAccountData=async(conn,guest)=>{
  const [friends]=await conn.query('SELECT id,user_id,friend_id,status,created_at,updated_at FROM friends WHERE user_id=? OR friend_id=? ORDER BY id',[guest,guest]);
  const [blocks]=await conn.query('SELECT blocker_id,blocked_id,created_at FROM user_blacklist WHERE blocker_id=? OR blocked_id=?',[guest,guest]);
  const authored={};for(const [table,col] of authoredTables){const [rows]=await conn.query('SELECT id FROM '+table+' WHERE '+col+'=? ORDER BY id',[guest]);authored[table]=rows.map(r=>Number(r.id));}
  return {friends,blocks,authored};
 };
 const accountCounts=a=>({friends:a?.friends?.length||0,blocks:a?.blocks?.length||0,publications:authoredTables.reduce((n,[table])=>n+(a?.authored?.[table]?.length||0),0)});
 const transferAccountData=async(conn,p,guest,target)=>{
  const out={friends:0,blocks:0,publications:0,conflicts:0};
  if(guest===target||!p.accountData)return out;
  // A block is always preserved; it takes precedence over friendship.
  // Read live rows instead of reviving relations removed by the other participant since export.
  for(const old of p.accountData.blocks||[]){
   const a=Number(old.blocker_id),b=Number(old.blocked_id);if(a!==guest&&b!==guest)continue;
   const [[live]]=await conn.query('SELECT * FROM user_blacklist WHERE blocker_id=? AND blocked_id=? FOR UPDATE',[a,b]);if(!live)continue;
   const x=remapUser(a,guest,target),y=remapUser(b,guest,target);if(x===y){out.conflicts++;continue;}
   const [created]=await conn.query('INSERT IGNORE INTO user_blacklist(blocker_id,blocked_id,created_at) VALUES(?,?,?)',[x,y,live.created_at]);out.blocks+=Number(created.affectedRows);
  }
  for(const old of p.accountData.friends||[]){
   const [[live]]=await conn.query('SELECT * FROM friends WHERE id=? FOR UPDATE',[old.id]);if(!live)continue;
   const a=Number(live.user_id),b=Number(live.friend_id);if(a!==guest&&b!==guest)continue;
   const x=remapUser(a,guest,target),y=remapUser(b,guest,target);if(x===y){out.conflicts++;continue;}
   const [[block]]=await conn.query('SELECT id FROM user_blacklist WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?) LIMIT 1',[x,y,y,x]);if(block){out.conflicts++;continue;}
   const [existing]=await conn.query('SELECT id FROM friends WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?) FOR UPDATE',[x,y,y,x]);if(existing.length){out.conflicts++;continue;}
   const [updated]=await conn.query('UPDATE friends SET user_id=?,friend_id=?,updated_at=? WHERE id=?',[x,y,live.updated_at,live.id]);out.friends+=Number(updated.affectedRows);
  }
  for(const [table,col] of authoredTables){const ids=p.accountData.authored?.[table]||[];if(ids.length){const [updated]=await conn.query('UPDATE '+table+' SET '+col+'=?,updated_at=updated_at WHERE '+col+'=? AND id IN (?)',[target,guest,ids]);out.publications+=Number(updated.affectedRows);}}
  return out;
 };

 const snapshot=async(guest,actor=0,removalReason=null)=>{
  await ensure();const conn=await db.getConnection();try{await conn.beginTransaction();
   if(removalReason!==null){
    const [[locked]]=await conn.query("SELECT g.converted,u.role FROM sb_guest_accounts g JOIN users u ON u.id=g.user_id WHERE g.user_id=? FOR UPDATE",[guest]);
    if(!locked||Number(locked.converted)||locked.role!=='user')fail(404,'Гостевой аккаунт не найден или уже преобразован.');
    const [[previous]]=await conn.query("SELECT archive_id FROM sb_guest_history_removed WHERE guest_id=?",[guest]);
    if(previous){await conn.commit();return {id:previous.archive_id,guestId:guest,alreadyRemoved:true};}
    // End the session in the same transaction as the archive. Failure rolls back both.
    await conn.query("UPDATE sb_guest_accounts SET revoked=1 WHERE user_id=? AND converted=0",[guest]);
   }
   const g=await getGuest(conn,guest);if(!g||Number(g.converted))fail(404,'Гостевой аккаунт недоступен для нового архива');
   const [personal]=await conn.query('SELECT c.id,c.user_id_1,c.user_id_2,u.username AS name,cc.cleared_at FROM chats c JOIN users u ON u.id=IF(c.user_id_1=?,c.user_id_2,c.user_id_1) LEFT JOIN chat_clears cc ON cc.chat_id=c.id AND cc.user_id=? WHERE c.user_id_1=? OR c.user_id_2=? ORDER BY c.id',[guest,guest,guest,guest]);
   const [groups]=await conn.query('SELECT gc.id,gc.name,cc.cleared_at FROM group_chat_members gm JOIN group_chats gc ON gc.id=gm.group_chat_id LEFT JOIN group_chat_clears cc ON cc.group_chat_id=gc.id AND cc.user_id=? WHERE gm.user_id=?',[guest,guest]);
   const dialogs=[];let total=0;
   for(const [scope,chats] of [['personal',personal],['group',groups]])for(const c of chats){
    const info=tableInfo(scope),peer=scope==='personal'?(Number(c.user_id_1)===guest?Number(c.user_id_2):Number(c.user_id_1)):null;
    const [rows]=await conn.query('SELECT * FROM '+info.table+' WHERE '+info.col+'=? AND COALESCE(is_deleted,0)=0 AND (? IS NULL OR created_at>?)'+(scope==='group'?' AND user_id=?':'')+' ORDER BY created_at,id LIMIT 10001',[c.id,c.cleared_at,c.cleared_at,...(scope==='group'?[guest]:[])]);
    total+=rows.length;if(total>10000)fail(413,'Архив превышает лимит 10 000 сообщений');
    if(rows.length)dialogs.push({scope,chatId:Number(c.id),peerId:peer,name:c.name,messages:rows.map(selectFields),...await collectMetadata(conn,scope,c.id,rows)});
   }
   const payload={version:1,guestId:guest,nickname:g.nickname,createdAt:new Date().toISOString(),dialogs,accountData:await collectAccountData(conn,guest),limitations:['Вложения сохраняются как ссылки на существующие файлы','В группах переносятся сообщения гостя; постоянный аккаунт должен уже быть участником','Диалоги с ранее очищенной целевой историей требуют ручной проверки','Друзья, блокировки и авторские публикации переносятся из сохранившихся записей базы; конфликтующие связи пропускаются','Пароли, токены, роли, GitHub-привязки и права в группах не переносятся']};
   const envelope=pack(payload);unpack(envelope);
   const archiveId=crypto.randomUUID();
   await conn.query('INSERT INTO sb_guest_history_archives(id,guest_id,nickname,body,signature,dialog_count,message_count,finalized) VALUES(?,?,?,?,?,?,?,?)',[archiveId,guest,g.nickname,envelope.body,envelope.signature,dialogs.length,total,Boolean(ended(g))]);
   await audit(conn,actor,guest,null,'archive',{archiveId,messages:total});
   if(removalReason!==null){
    await conn.query("UPDATE users SET isBlocked='заблокирован',reason_blocked=? WHERE id=? AND role='user'",[removalReason,guest]);
    await conn.query("INSERT INTO sb_guest_history_removed(guest_id,archive_id,admin_id,reason) VALUES(?,?,?,?)",[guest,archiveId,actor,removalReason]);
    await audit(conn,actor,guest,null,'remove_guest',{archiveId,reason:removalReason});
   }
   await conn.commit();return {id:archiveId,guestId:guest,dialogs:dialogs.length,messages:total};
  }catch(e){await conn.rollback();throw e;}finally{conn.release();}
 };
 const load=async(body)=>{
  if(body?.envelope){const p=unpack(body.envelope);return {payload:p,signature:body.envelope.signature};}
  if(!/^[a-f0-9-]{36}$/.test(String(body?.archiveId)))fail(400,'Выберите архив');
  const [[row]]=await db.query('SELECT body,signature FROM sb_guest_history_archives WHERE id=?',[body.archiveId]);
  if(!row)fail(404,'Архив не найден');
  return {payload:unpack({format:'socialbird.guest-history.v1',body:row.body,signature:row.signature}),signature:row.signature};
 };
 const targetInfo=async(conn,p,target)=>{
  const guest=id(p.guestId),g=await getGuest(conn,guest);
  if(g&&Number(g.converted)&&target!==guest)fail(409,'Гость уже преобразован в постоянный аккаунт.');
  if(g&&!Number(g.converted)&&!ended(g))fail(409,'Сначала завершите гостевой доступ.');
  const [[u]]=await conn.query("SELECT u.id,u.username,u.email,u.isBlocked,g.converted FROM users u LEFT JOIN sb_guest_accounts g ON g.user_id=u.id WHERE u.id=?",[target]);
  if(!u||u.isBlocked==='заблокирован'||u.converted!==null&&u.converted!==undefined&&!Number(u.converted))fail(400,'Нужен действующий зарегистрированный аккаунт.');
  const [[mapped]]=await conn.query('SELECT target_id FROM sb_guest_history_targets WHERE guest_id=?',[guest]);
  if(mapped&&Number(mapped.target_id)!==target)fail(409,'История уже назначена другому аккаунту.');
  return u;
 };
 const getPlan=async(conn,p,target)=>{
  const dialogs=[];let count=0;
  for(const d of p.dialogs){
   const scope=d.scope,source=id(d.chatId),step={scope,source,name:d.name,count:d.messages.length};tableInfo(scope);
   let dst=null;
   if(scope==='group'){
    const [[member]]=await conn.query('SELECT group_chat_id FROM group_chat_members WHERE group_chat_id=? AND user_id=?',[source,target]);
    if(!member){dialogs.push({...step,skip:'Новый аккаунт не является участником группы'});continue;}dst=source;
   }else{
    const peer=id(d.peerId);
    if(peer===target){dialogs.push({...step,skip:'Диалог с самим собой'});continue;}
    const [[u]]=await conn.query('SELECT username FROM users WHERE id=?',[peer]);if(!u){dialogs.push({...step,skip:'Собеседник удалён'});continue;}
    const [sourceClear]=await conn.query('SELECT cleared_at FROM chat_clears WHERE chat_id=? AND user_id=?',[source,peer]);
    if(sourceClear.some(c=>d.messages.some(m=>new Date(m.created_at)<=new Date(c.cleared_at)))){dialogs.push({...step,skip:'Собеседник ранее очистил часть исходной истории'});continue;}
    const [existing]=await conn.query('SELECT id FROM chats WHERE (user_id_1=? AND user_id_2=?) OR (user_id_1=? AND user_id_2=?) ORDER BY id',[target,peer,peer,target]);
    if(existing.length>1){dialogs.push({...step,skip:'Несколько существующих диалогов — требуется ручная проверка'});continue;}dst=existing[0]?.id||null;
   }
   if(dst){const clearTable=scope==='group'?'group_chat_clears':'chat_clears',col=tableInfo(scope).col;const [clears]=await conn.query('SELECT cleared_at FROM '+clearTable+' WHERE '+col+'=? AND user_id IN (?)',[dst,scope==='personal'?[target,Number(d.peerId)]:[target]]);if(clears.some(clear=>d.messages.some(m=>new Date(m.created_at)<=new Date(clear.cleared_at)))){dialogs.push({...step,skip:'В целевом диалоге ранее очищена история'});continue;}}
   count+=d.messages.length;dialogs.push({...step,destination:dst,merge:Boolean(dst)});
  }
  return {dialogs,count,accountData:accountCounts(p.accountData)};
 };
 const route=fn=>wrap(async(req,res)=>{const actor=await admin(req);await ensure();await fn(req,res,actor);});
 app.get('/admin/desktop/guest-removed',route(async(req,res)=>{
  const [rows]=await db.query('SELECT guest_id FROM sb_guest_history_removed');
  res.json({ids:rows.map(r=>Number(r.guest_id))});
 }));
 app.post('/admin/desktop/guest-accounts/:id/remove',route(async(req,res,actor)=>{
  const guest=id(req.params.id),reason=typeof req.body?.reason==='string'?req.body.reason.trim():'';
  if(guest===actor)fail(400,'Нельзя удалить собственный аккаунт.');
  if(!reason||reason.length>500)fail(400,'Укажите причину удаления.');
  const result=await snapshot(guest,actor,reason);
  try{disconnect(guest);}catch(e){console.warn('Guest disconnect:',e.message);}
  res.json({ok:true,...result});
 }));
 app.get('/admin/desktop/guest-history',route(async(req,res)=>{const [rows]=await db.query('SELECT id,guest_id,nickname,dialog_count,message_count,created_at FROM sb_guest_history_archives ORDER BY created_at DESC LIMIT 500');res.json(rows);}));
 app.post('/admin/desktop/guest-history/create',route(async(req,res,actor)=>res.status(201).json(await snapshot(id(req.body?.guestId),actor))));
 app.get('/admin/desktop/guest-history/:id/export',route(async(req,res,actor)=>{
  if(!/^[a-f0-9-]{36}$/.test(req.params.id))fail(400,'Некорректный архив');
  const [[a]]=await db.query('SELECT guest_id,body,signature FROM sb_guest_history_archives WHERE id=?',[req.params.id]);if(!a)fail(404,'Архив не найден');
  await audit(db,actor,a.guest_id,null,'export',{archiveId:req.params.id});res.json({format:'socialbird.guest-history.v1',body:a.body,signature:a.signature});
 }));
 app.post('/admin/desktop/guest-history/preview',route(async(req,res,actor)=>{
  const {payload:p}=await load(req.body),target=id(req.body?.targetId),u=await targetInfo(db,p,target),plan=await getPlan(db,p,target);
  await audit(db,actor,p.guestId,target,'preview',{count:plan.count});res.json({guestId:p.guestId,nickname:p.nickname,targetId:target,targetName:u.username,...plan,limitations:p.limitations});
 }));
 const restoreMetadata=async(conn,d,old,newId,dest,guest,target,live)=>{
  const info=tableInfo(d.scope);
  const items=[['pins',info.pins,'user_id,message_id,created_at'],['reactions','chat_message_reactions','scope,chat_id,message_id,user_id,reaction_key,created_at'],['receipts','chat_message_receipts','scope,chat_id,message_id,user_id,delivered_at,read_at']];
  for(const [key,table,columns] of items){
   if(!await hasTable(conn,table))continue;
   const isPin=key==='pins',where=isPin?'message_id=?':'scope=? AND chat_id=? AND message_id=?',args=isPin?[old]:[d.scope,d.chatId,old];
   const onlyGuest=live&&d.scope==='group';
   const liveWhere=where+(onlyGuest?' AND user_id=?':'');const liveArgs=onlyGuest?[...args,guest]:args;
   const rows=live?(await conn.query('SELECT '+columns+' FROM '+table+' WHERE '+liveWhere,liveArgs))[0]:(d[key]||[]).filter(x=>Number(x.message_id)===old);
   if(live)await conn.query('DELETE FROM '+table+' WHERE '+liveWhere,liveArgs);
   for(const row of rows){
    const uid=remapUser(row.user_id,guest,target);
    // Do not attach stale or unauthorized participants' personal metadata.
    if(d.scope==='personal'&&![target,Number(d.peerId)].includes(Number(uid)))continue;
    if(d.scope==='group'){const [[member]]=await conn.query('SELECT user_id FROM group_chat_members WHERE group_chat_id=? AND user_id=?',[dest,uid]);if(!member)continue;}
    const vals=columns.split(',').map(col=>col==='scope'?d.scope:col==='chat_id'?dest:col==='message_id'?newId:col==='user_id'?uid:row[col]===null?null:col.endsWith('_at')?new Date(row[col]):row[col]);
    await conn.query('INSERT IGNORE INTO '+table+' ('+columns+') VALUES ('+vals.map(()=>'?').join(',')+')',vals);
   }
  }
 };
 app.post('/admin/desktop/guest-history/restore',route(async(req,res,actor)=>{
  const b=req.body||{},target=id(b.targetId),{payload:p,signature}=await load(b),guest=id(p.guestId),reason=typeof b.reason==='string'?b.reason.trim():'';
  if(b.verifiedOwnership!==true||reason.length<10||reason.length>500)fail(400,'Подтвердите проверку принадлежности аккаунтов и укажите основание');
  const conn=await db.getConnection();let locked=false,transaction=false;
  try{
   const [[lock]]=await conn.query('SELECT GET_LOCK(?,10) AS acquired',['sb_guest_history:'+guest]);if(!Number(lock.acquired))fail(409,'Перенос уже выполняется');locked=true;
   await targetInfo(conn,p,target);
   const plan=await getPlan(conn,p,target);if(!plan.count&&!Object.values(plan.accountData).some(Boolean))fail(409,'Нет доступных данных для переноса');
   await conn.beginTransaction();transaction=true;
   await conn.query('INSERT IGNORE INTO sb_guest_history_targets(guest_id,target_id,admin_id,reason) VALUES(?,?,?,?)',[guest,target,actor,reason]);
   const [[mappingTarget]]=await conn.query('SELECT target_id FROM sb_guest_history_targets WHERE guest_id=? FOR UPDATE',[guest]);if(Number(mappingTarget.target_id)!==target)fail(409,'История уже назначена другому аккаунту');
   let moved=0,restored=0,duplicates=0,skipped=0;
   for(const d of p.dialogs){
    const step=plan.dialogs.find(x=>x.scope===d.scope&&x.source===Number(d.chatId));if(!step||step.skip){skipped+=d.messages.length;continue;}
    const info=tableInfo(d.scope),peer=d.scope==='personal'?id(d.peerId):null;let dest=step.destination;
    if(!dest){const [result]=await conn.query('INSERT INTO chats(user_id_1,user_id_2) VALUES(?,?)',[target,peer]);dest=result.insertId;}
    const mapping=new Map(),created=[];
    for(const m of d.messages){
     const old=id(m.id),allowed=d.scope==='personal'?[guest,peer]:[guest];if(!allowed.includes(Number(m.user_id))){skipped++;continue;}
     const [[known]]=await conn.query('SELECT target_message,target_chat FROM sb_guest_history_mapping WHERE guest_id=? AND scope=? AND source_chat=? AND source_message=?',[guest,d.scope,d.chatId,old]);
     if(known){if(Number(known.target_chat)===Number(dest))mapping.set(old,Number(known.target_message));duplicates++;continue;}
     const [[live]]=await conn.query('SELECT * FROM '+info.table+' WHERE id=? AND '+info.col+'=? FOR UPDATE',[old,d.chatId]);
     if(live&&(Number(live.is_deleted)||!allowed.includes(Number(live.user_id)))){skipped++;continue;}
     const author=remapUser(live?.user_id??m.user_id,guest,target);let newId=old;
     if(live){
      await conn.query('UPDATE '+info.table+' SET '+info.col+'=?,user_id=?,pinned_by=IF(pinned_by=?, ?, pinned_by) WHERE id=?',[dest,author,guest,target,old]);moved++;
     }else{
      const names=[info.col,'user_id','message','media','file_name','file_size','created_at','is_pinned','pinned_at','pinned_by','sticker_id','reply_to_id','forward_author','edited_at'];
      const values=[dest,author,m.message,m.media,m.file_name,m.file_size,new Date(m.created_at),Boolean(m.is_pinned),m.pinned_at?new Date(m.pinned_at):null,remapUser(m.pinned_by,guest,target),m.sticker_id,null,m.forward_author,m.edited_at?new Date(m.edited_at):null];
      if(d.scope==='personal'){names.push(String.fromCharCode(96)+'read'+String.fromCharCode(96));values.push(Boolean(m.read));}
      const [result]=await conn.query('INSERT INTO '+info.table+'('+names.join(',')+') VALUES('+values.map(()=>'?').join(',')+')',values);newId=result.insertId;restored++;
     }
     await restoreMetadata(conn,d,old,newId,dest,guest,target,Boolean(live));
     mapping.set(old,Number(newId));created.push({id:newId,oldReply:live?.reply_to_id??m.reply_to_id});
     await conn.query('INSERT INTO sb_guest_history_mapping(guest_id,scope,source_chat,source_message,target_chat,target_message) VALUES(?,?,?,?,?,?)',[guest,d.scope,d.chatId,old,dest,newId]);
    }
    for(const m of created)if(m.oldReply){let newReply=mapping.get(Number(m.oldReply));if(!newReply&&d.scope==='group'){const [[existing]]=await conn.query('SELECT id FROM group_chat_messages WHERE id=? AND group_chat_id=? AND COALESCE(is_deleted,0)=0',[m.oldReply,dest]);newReply=existing?.id;}await conn.query('UPDATE '+info.table+' SET reply_to_id=? WHERE id=? AND '+info.col+'=?',[newReply||null,m.id,dest]);}
   }
   const accountData=await transferAccountData(conn,p,guest,target);
   await audit(conn,actor,guest,target,'restore',{reason,moved,restored,duplicates,skipped,accountData});await conn.commit();transaction=false;
   res.json({moved,restored,duplicates,skipped,accountData});
  }catch(e){if(transaction)await conn.rollback();throw e;}finally{try{if(locked)await conn.query('SELECT RELEASE_LOCK(?)',['sb_guest_history:'+guest]);}finally{conn.release();}}
 }));
 let scanning=false;
 const archiveExpired=async()=>{if(scanning)return;scanning=true;try{await ensure();const [rows]=await db.query('SELECT g.user_id FROM sb_guest_accounts g JOIN sb_guest_invites i ON i.id=g.invite_id WHERE g.converted=0 AND (g.revoked=1 OR g.expires<=UNIX_TIMESTAMP() OR i.revoked=1 OR i.expires<=UNIX_TIMESTAMP()) AND NOT EXISTS(SELECT 1 FROM sb_guest_history_archives a WHERE a.guest_id=g.user_id AND a.finalized=1) AND NOT EXISTS(SELECT 1 FROM sb_guest_history_targets t WHERE t.guest_id=g.user_id) LIMIT 10');for(const row of rows)try{await snapshot(Number(row.user_id));}catch(e){console.warn('Guest history archive:',row.user_id,e.message);}}finally{scanning=false;}};
 const timer=setInterval(()=>void archiveExpired().catch(e=>console.warn('Guest archive scan:',e.message)),60000);timer.unref();
 return {archiveExpired};
};
module.exports={createGuestHistory,pack,unpack,remapUser,tableInfo};

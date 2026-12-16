const {ensureReplySchema,validateChatReply}=require('./chat-replies.cjs');
const fail=(status,message)=>Object.assign(new Error(message),{status});
const positive=v=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<=0)throw fail(400,'Некорректный ID');return n;};
const scopeInfo=scope=>{if(scope==='personal')return {table:'messages',col:'chat_id',event:'NEW_MESSAGE'};if(scope==='group')return {table:'group_chat_messages',col:'group_chat_id',event:'NEW_GROUP_MESSAGE'};throw fail(400,'Некорректный тип чата');};
const isUnicodeReaction=v=>typeof v==='string'&&v.length<=64&&/^(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|(?:\p{Emoji_Presentation}|\p{Extended_Pictographic})(?:\uFE0F)?\p{Emoji_Modifier}?(?:[\u{E0020}-\u{E007E}]+\u{E007F})?(?:\u200D(?:\p{Emoji_Presentation}|\p{Extended_Pictographic})(?:\uFE0F)?\p{Emoji_Modifier}?)*)$/u.test(v);
const forwardContent=(row,options)=>({message:options.hideCaption&&(row.media||row.sticker_id)?'':row.message||'',media:row.media||null,file_name:row.file_name||null,file_size:row.file_size||null,sticker_id:row.sticker_id||null,forward_author:options.hideAuthor?null:row.forward_author||row.username||null});
const registerChatActions=({app,db,verifyToken,notifyClients,getChatParticipants,hasUserBlockBetween})=>{
 let schema;
 const ensure=()=>{if(!schema){schema=(async()=>{
  await ensureReplySchema(db);
  for(const table of ['messages','group_chat_messages']){
   for(const [col,def] of [['forward_author','VARCHAR(255) NULL'],['edited_at','DATETIME NULL'],['sticker_id','BIGINT UNSIGNED NULL']]){
    const [rows]=await db.query('SHOW COLUMNS FROM '+table+' LIKE ?',[col]);
    if(!rows.length)try{await db.query('ALTER TABLE '+table+' ADD COLUMN '+col+' '+def);}catch(e){if(e.code!=='ER_DUP_FIELDNAME')throw e;}
   }
  }
  await db.query("CREATE TABLE IF NOT EXISTS sb_chat_language_cache (cache_key CHAR(64) CHARACTER SET ascii PRIMARY KEY,result JSON NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB");
  await db.query("CREATE TABLE IF NOT EXISTS sb_hidden_dialogs (user_id BIGINT UNSIGNED NOT NULL, peer_id BIGINT UNSIGNED NOT NULL, last_message_id BIGINT UNSIGNED NOT NULL DEFAULT 0, hidden_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,peer_id)) ENGINE=InnoDB");
  await db.query("CREATE TABLE IF NOT EXISTS chat_custom_reactions (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, owner_id BIGINT UNSIGNED NOT NULL, name VARCHAR(60) NOT NULL, pack_name VARCHAR(80) NOT NULL, mime VARCHAR(32) NOT NULL, image MEDIUMBLOB NOT NULL, visibility VARCHAR(16) NOT NULL DEFAULT 'private', group_id BIGINT UNSIGNED NULL, active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, KEY(owner_id), KEY(group_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
  await db.query("CREATE TABLE IF NOT EXISTS chat_message_receipts (scope VARCHAR(8) CHARACTER SET ascii NOT NULL, chat_id BIGINT UNSIGNED NOT NULL, message_id BIGINT UNSIGNED NOT NULL, user_id BIGINT UNSIGNED NOT NULL, delivered_at DATETIME NOT NULL, read_at DATETIME NULL, PRIMARY KEY(scope,chat_id,message_id,user_id), KEY(scope,chat_id,message_id)) ENGINE=InnoDB");
  await db.query("CREATE TABLE IF NOT EXISTS chat_message_reactions (scope VARCHAR(8) CHARACTER SET ascii NOT NULL, chat_id BIGINT UNSIGNED NOT NULL, message_id BIGINT UNSIGNED NOT NULL, user_id BIGINT UNSIGNED NOT NULL, reaction_key VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(scope,chat_id,message_id,user_id,reaction_key), KEY(scope,chat_id,message_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
 })();schema.catch(()=>{schema=null;});}return schema;};
 const access=async(scope,chatId,userId,write=false)=>{
  scopeInfo(scope);
  let ids;
  if(scope==='personal'){ids=(await getChatParticipants(chatId)||[]).map(Number);if(!ids.includes(userId))throw fail(403,'Нет доступа к чату');if(write){const other=ids.find(x=>x!==userId);if(other&&await hasUserBlockBetween(userId,other))throw fail(403,'Отправка ограничена');}}
  else {const [rows]=await db.query('SELECT user_id FROM group_chat_members WHERE group_chat_id=?',[chatId]);ids=rows.map(x=>Number(x.user_id));if(!ids.includes(userId))throw fail(403,'Нет доступа к группе');}
  return ids;
 };
 const visible=async(scope,chatId,userId,id)=>{if(await validateChatReply(db,scope,chatId,userId,id)===false)throw fail(404,'Сообщение недоступно');};
 const route=fn=>async(req,res)=>{try{await ensure();await fn(req,res,positive(req.user.id));}catch(e){if(!e.status)console.error('Chat actions:',e);res.status(e.status||500).json({message:e.status?e.message:'Ошибка операции с сообщением'});}};
 require('./chat-language.cjs').registerLanguage({app,db,verifyToken,route,access,visible,scopeInfo,positive});
 const sendEvent=(type,data,ids)=>{if(ids.length)notifyClients({type,data:{...data,recipientIds:ids}});};

 // Personal list preference, independent of friendship, peer availability and shared message history.
 app.get('/chat-actions/hidden-dialogs',verifyToken,route(async(req,res,uid)=>{
  const [rows]=await db.query("SELECT h.peer_id FROM sb_hidden_dialogs h WHERE h.user_id=? AND NOT EXISTS (SELECT 1 FROM chats c JOIN messages m ON m.chat_id=c.id WHERE ((c.user_id_1=h.user_id AND c.user_id_2=h.peer_id) OR (c.user_id_2=h.user_id AND c.user_id_1=h.peer_id)) AND m.id>h.last_message_id AND m.user_id=h.peer_id AND COALESCE(m.is_deleted,0)=0)",[uid]);
  res.json({ids:rows.map(r=>Number(r.peer_id))});
 }));
 app.post('/chat-actions/hidden-dialogs',verifyToken,route(async(req,res,uid)=>{
  const peer=positive(req.body?.peerId),hidden=req.body?.hidden;
  if(peer===uid||typeof hidden!=='boolean')throw fail(400,'Некорректный диалог');
  if(!hidden){await db.query('DELETE FROM sb_hidden_dialogs WHERE user_id=? AND peer_id=?',[uid,peer]);return res.json({ok:true});}
  const [[link]]=await db.query("SELECT 1 AS allowed FROM chats WHERE (user_id_1=? AND user_id_2=?) OR (user_id_1=? AND user_id_2=?) UNION SELECT 1 FROM friends WHERE status='accepted' AND ((user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)) LIMIT 1",[uid,peer,peer,uid,uid,peer,peer,uid]);
  if(!link)throw fail(404,'Диалог не найден');
  await db.query("INSERT INTO sb_hidden_dialogs(user_id,peer_id,last_message_id) SELECT ?,?,COALESCE(MAX(m.id),0) FROM chats c LEFT JOIN messages m ON m.chat_id=c.id WHERE (c.user_id_1=? AND c.user_id_2=?) OR (c.user_id_1=? AND c.user_id_2=?) ON DUPLICATE KEY UPDATE last_message_id=VALUES(last_message_id),hidden_at=CURRENT_TIMESTAMP",[uid,peer,uid,peer,peer,uid]);
  res.json({ok:true});
 }));

 app.post('/chat-actions/edit',verifyToken,route(async(req,res,uid)=>{
  const {scope,chatId,messageId,message}=req.body||{},cid=positive(chatId),mid=positive(messageId),info=scopeInfo(scope);
  if(typeof message!=='string'||message.length>20000)throw fail(400,'Некорректный текст');
  const recipients=await access(scope,cid,uid,true);await visible(scope,cid,uid,mid);
  const [rows]=await db.query('SELECT user_id,media,sticker_id FROM '+info.table+' WHERE id=? AND '+info.col+'=?',[mid,cid]);const m=rows[0];
  if(!m||Number(m.user_id)!==uid||m.sticker_id)throw fail(403,'Можно редактировать только свои сообщения');
  if(!message.trim()&&!m.media)throw fail(400,'Введите текст');
  await db.query('UPDATE '+info.table+' SET message=?,edited_at=NOW() WHERE id=? AND '+info.col+'=? AND user_id=? AND COALESCE(is_deleted,0)=0',[message.trim(),mid,cid,uid]);
  const [out]=await db.query('SELECT m.*,u.username,u.avatar FROM '+info.table+' m JOIN users u ON u.id=m.user_id WHERE m.id=?',[mid]);if(!out.length)throw fail(404,'Сообщение удалено');
  sendEvent('CHAT_MESSAGE_EDITED',{scope,chatId:cid,message:out[0]},recipients);res.json(out[0]);
 }));
 app.post('/chat-actions/receipts/ack',verifyToken,route(async(req,res,uid)=>{
  const {scope,chatId,messageIds,read}=req.body||{},cid=positive(chatId),info=scopeInfo(scope);
  if(!Array.isArray(messageIds)||messageIds.length>200||typeof read!=='boolean')throw fail(400,'Некорректное подтверждение');
  const recipients=await access(scope,cid,uid);
  const ids=[...new Set(messageIds.map(positive))];if(!ids.length)return res.json({ok:true});
  const clear=scope==='personal'?'chat_clears':'group_chat_clears';
  const [rows]=await db.query('SELECT m.id,m.user_id FROM '+info.table+' m LEFT JOIN '+clear+' cc ON cc.'+info.col+'=m.'+info.col+' AND cc.user_id=? WHERE m.'+info.col+'=? AND m.id IN (?) AND m.user_id<>? AND COALESCE(m.is_deleted,0)=0 AND (cc.cleared_at IS NULL OR m.created_at>cc.cleared_at)',[uid,cid,ids,uid]);
  if(rows.length){const now=new Date();await db.query('INSERT INTO chat_message_receipts (scope,chat_id,message_id,user_id,delivered_at,read_at) VALUES ? ON DUPLICATE KEY UPDATE read_at=COALESCE(read_at,VALUES(read_at))',[rows.map(m=>[scope,cid,m.id,uid,now,read?now:null])]);sendEvent('CHAT_RECEIPTS_CHANGED',{scope,chatId:cid},[...new Set(rows.map(m=>Number(m.user_id)))].filter(id=>recipients.includes(id)));}
  res.json({ok:true});
 }));
 app.post('/chat-actions/receipts/list',verifyToken,route(async(req,res,uid)=>{
  const {scope,chatId,messageIds}=req.body||{},cid=positive(chatId),info=scopeInfo(scope);await access(scope,cid,uid);
  if(!Array.isArray(messageIds)||messageIds.length>200)throw fail(400,'Некорректный список');
  const ids=[...new Set(messageIds.map(positive))];if(!ids.length)return res.json({});
  const [rows]=await db.query('SELECT r.message_id,r.read_at,u.username FROM chat_message_receipts r JOIN '+info.table+' m ON m.id=r.message_id AND m.'+info.col+'=r.chat_id JOIN users u ON u.id=r.user_id WHERE r.scope=? AND r.chat_id=? AND m.user_id=? AND m.id IN (?)',[scope,cid,uid,ids]);const out={};for(const row of rows){const o=out[row.message_id]||={delivered:[],read:[]};o.delivered.push(row.username);if(row.read_at)o.read.push(row.username);}res.json(out);
 }));
 app.get('/chat-actions/destinations',verifyToken,route(async(req,res,uid)=>{
  const [p]=await db.query("SELECT c.id, u.username AS name FROM chats c JOIN users u ON u.id=IF(c.user_id_1=?,c.user_id_2,c.user_id_1) WHERE c.user_id_1=? OR c.user_id_2=?",[uid,uid,uid]);
  const [g]=await db.query('SELECT gc.id,gc.name FROM group_chats gc JOIN group_chat_members m ON m.group_chat_id=gc.id WHERE m.user_id=?',[uid]);
  res.json([...p.map(x=>({...x,scope:'personal'})),...g.map(x=>({...x,scope:'group'}))]);
 }));
 app.post('/chat-actions/forward',verifyToken,route(async(req,res,uid)=>{
  const b=req.body||{},src=b.source||{},dst=b.destination||{},si=scopeInfo(src.scope),di=scopeInfo(dst.scope),sc=positive(src.chatId),dc=positive(dst.chatId);
  if(!Array.isArray(b.messageIds)||!b.messageIds.length||b.messageIds.length>50)throw fail(400,'Выберите от 1 до 50 сообщений');
  const ids=[...new Set(b.messageIds.map(positive))],comment=typeof b.comment==='string'?b.comment.trim():'';
  if(comment.length>4000)throw fail(400,'Комментарий слишком длинный');
  await access(src.scope,sc,uid);const recipients=await access(dst.scope,dc,uid,true);
  for(const id of ids)await visible(src.scope,sc,uid,id);
  const [rows]=await db.query('SELECT m.*,u.username FROM '+si.table+' m JOIN users u ON u.id=m.user_id WHERE m.'+si.col+'=? AND m.id IN (?) AND COALESCE(m.is_deleted,0)=0 ORDER BY m.created_at,m.id',[sc,ids]);
  if(rows.length!==ids.length)throw fail(404,'Исходное сообщение недоступно');
  const conn=await db.getConnection();const sent=[];
  try{await conn.beginTransaction();
   const payloads=rows.map(row=>forwardContent(row,{hideAuthor:b.hideAuthor===true,hideCaption:b.hideCaption===true}));
   if(comment)payloads.push({message:comment,media:null,file_name:null,file_size:null,sticker_id:null,forward_author:null});
   for(const m of payloads){
    const [result]=await conn.query('INSERT INTO '+di.table+' ('+di.col+',user_id,message,media,file_name,file_size,sticker_id,forward_author) VALUES (?,?,?,?,?,?,?,?)',[dc,uid,m.message,m.media,m.file_name,m.file_size,m.sticker_id,m.forward_author]);
    const [out]=await conn.query('SELECT m.*,u.username,u.avatar FROM '+di.table+' m JOIN users u ON u.id=m.user_id WHERE m.id=?',[result.insertId]);sent.push(out[0]);
   }
   await conn.commit();
  }catch(e){await conn.rollback();throw e;}finally{conn.release();}
  for(const m of sent)sendEvent(di.event,m,recipients.filter(id=>id!==uid));
  res.status(201).json({messages:sent});
 }));
 const getRows=async(scope,chatId,ids,uid)=>{
  if(!ids.length)return [];
  const info=scopeInfo(scope),clear=scope==='personal'?'chat_clears':'group_chat_clears';
  const [rows]=await db.query('SELECT r.message_id,r.user_id,r.reaction_key,u.username,c.name,c.pack_name FROM chat_message_reactions r JOIN '+info.table+' m ON m.id=r.message_id AND m.'+info.col+'=r.chat_id JOIN users u ON u.id=r.user_id LEFT JOIN '+clear+' cc ON cc.'+info.col+'=m.'+info.col+' AND cc.user_id=? LEFT JOIN chat_custom_reactions c ON r.reaction_key=CONCAT(\'c:\',c.id) WHERE r.scope=? AND r.chat_id=? AND r.message_id IN (?) AND COALESCE(m.is_deleted,0)=0 AND (cc.cleared_at IS NULL OR m.created_at>cc.cleared_at) ORDER BY r.created_at',[uid,scope,chatId,ids]);
  return rows;
 };
 const aggregate=(rows,uid)=>{const map={};for(const r of rows){const a=map[r.message_id]||=[];let v=a.find(x=>x.key===r.reaction_key);if(!v){v={key:r.reaction_key,name:r.name||null,count:0,mine:false,users:[]};a.push(v);}v.count++;v.mine ||=Number(r.user_id)===uid;if(v.users.length<100)v.users.push(r.username);}return map;};
 app.post('/chat-actions/reactions/list',verifyToken,route(async(req,res,uid)=>{
  const {scope,chatId,messageIds}=req.body||{},cid=positive(chatId);await access(scope,cid,uid);
  if(!Array.isArray(messageIds)||messageIds.length>200)throw fail(400,'Слишком много сообщений');
  res.json(aggregate(await getRows(scope,cid,[...new Set(messageIds.map(positive))],uid),uid));
 }));
 app.post('/chat-actions/reactions/set',verifyToken,route(async(req,res,uid)=>{
  const {scope,chatId,messageId,key,active}=req.body||{},cid=positive(chatId),mid=positive(messageId);if(typeof active!=='boolean'||typeof key!=='string')throw fail(400,'Некорректная реакция');
  const recipients=await access(scope,cid,uid,true);await visible(scope,cid,uid,mid);
  if(/^c:[1-9]\d*$/.test(key)){
   if(active){const [rows]=await db.query("SELECT id FROM chat_custom_reactions WHERE id=? AND active=1 AND (owner_id=? OR visibility='public' OR (visibility='group' AND group_id=?)) AND (visibility<>'group' OR group_id=?)",[positive(key.slice(2)),uid,scope==='group'?cid:0,scope==='group'?cid:0]);if(!rows.length)throw fail(403,'Реакция недоступна');}
  }else if(!isUnicodeReaction(key))throw fail(400,'Некорректный эмодзи');
  if(active){const [counts]=await db.query('SELECT COUNT(*) AS n FROM chat_message_reactions WHERE scope=? AND chat_id=? AND message_id=? AND user_id=?',[scope,cid,mid,uid]);if(Number(counts[0].n)>=30)throw fail(400,'Не более 30 реакций на сообщение');await db.query('INSERT IGNORE INTO chat_message_reactions (scope,chat_id,message_id,user_id,reaction_key) VALUES (?,?,?,?,?)',[scope,cid,mid,uid,key]);}
  else await db.query('DELETE FROM chat_message_reactions WHERE scope=? AND chat_id=? AND message_id=? AND user_id=? AND reaction_key=?',[scope,cid,mid,uid,key]);
  sendEvent('CHAT_REACTIONS_CHANGED',{scope,chatId:cid,messageId:mid},recipients);
  res.json(aggregate(await getRows(scope,cid,[mid],uid),uid));
 }));
 app.get('/chat-actions/reaction-library',verifyToken,route(async(req,res,uid)=>{
  let gid=0;if(req.query.scope==='group'){gid=positive(req.query.chatId);await access('group',gid,uid);}
  const [rows]=await db.query("SELECT id,owner_id,name,pack_name,visibility,group_id FROM chat_custom_reactions WHERE active=1 AND (owner_id=? OR visibility='public' OR (visibility='group' AND group_id=?)) AND (visibility<>'group' OR group_id=? OR owner_id=?) ORDER BY pack_name,name LIMIT 500",[uid,gid,gid,uid]);res.json(rows);
 }));
 app.post('/chat-actions/reaction-library',verifyToken,route(async(req,res,uid)=>{
  const b=req.body||{},name=String(b.name||'').trim(),pack=String(b.pack||'').trim(),mime=String(b.mime||''),visibility=b.visibility||'private';
  if(!name||name.length>60||!pack||pack.length>80||!['private','public','group'].includes(visibility)||!['image/png','image/gif','image/webp'].includes(mime)||typeof b.data!=='string'||b.data.length>350000||!/^[A-Za-z0-9+/]+={0,2}$/.test(b.data))throw fail(400,'Некорректный файл или название');
  let gid=null;if(visibility==='group'){gid=positive(b.groupId);await access('group',gid,uid);}
  const bytes=Buffer.from(b.data,'base64');if(bytes.length>256*1024||bytes.length<12)throw fail(400,'Максимум 256 КБ');
  const png=mime==='image/png'&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const gif=mime==='image/gif'&&/^GIF8[79]a$/.test(bytes.toString('ascii',0,6));
  const webp=mime==='image/webp'&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
  if(!png&&!gif&&!webp)throw fail(400,'Формат файла не совпадает');
  if(png&&(bytes.length<24||bytes.readUInt32BE(16)>512||bytes.readUInt32BE(20)>512))throw fail(400,'Размер до 512×512');
  if(gif&&(bytes.readUInt16LE(6)>512||bytes.readUInt16LE(8)>512))throw fail(400,'Размер до 512×512');
  const [cnt]=await db.query('SELECT COUNT(*) n FROM chat_custom_reactions WHERE owner_id=? AND active=1',[uid]);if(Number(cnt[0].n)>=100)throw fail(400,'Лимит 100 пользовательских реакций');
  const [result]=await db.query('INSERT INTO chat_custom_reactions (owner_id,name,pack_name,mime,image,visibility,group_id) VALUES (?,?,?,?,?,?,?)',[uid,name,pack,mime,bytes,visibility,gid]);res.status(201).json({id:result.insertId});
 }));
 app.patch('/chat-actions/reaction-library/:id',verifyToken,route(async(req,res,uid)=>{
  const id=positive(req.params.id),name=String(req.body?.name||'').trim(),pack=String(req.body?.pack||'').trim();if(!name||name.length>60||!pack||pack.length>80)throw fail(400,'Некорректное название');
  const [out]=await db.query('UPDATE chat_custom_reactions SET name=?,pack_name=? WHERE id=? AND owner_id=? AND active=1',[name,pack,id,uid]);if(!out.affectedRows)throw fail(404,'Реакция не найдена');res.json({ok:true});
 }));
 app.delete('/chat-actions/reaction-library/:id',verifyToken,route(async(req,res,uid)=>{
  const [out]=await db.query('UPDATE chat_custom_reactions SET active=0 WHERE id=? AND owner_id=?',[positive(req.params.id),uid]);if(!out.affectedRows)throw fail(404,'Реакция не найдена');res.json({ok:true});
 }));
 // Private/group images are available only to owners, eligible library users,
 // or members who can see a message on which that reaction was used.
 app.get('/chat-actions/reaction-image/:id',verifyToken,route(async(req,res,uid)=>{
  const rid=positive(req.params.id),key='c:'+rid;
  const [rows]=await db.query('SELECT id,owner_id,mime,image,visibility,group_id,active FROM chat_custom_reactions WHERE id=?',[rid]);const row=rows[0];if(!row)throw fail(404,'Реакция не найдена');
  let allowed=Number(row.owner_id)===uid||(Number(row.active)&&row.visibility==='public');
  if(!allowed&&Number(row.active)&&row.visibility==='group'){const [members]=await db.query('SELECT 1 FROM group_chat_members WHERE group_chat_id=? AND user_id=?',[row.group_id,uid]);allowed=members.length>0;}
  if(!allowed){
   const [p]=await db.query("SELECT 1 FROM chat_message_reactions r JOIN messages m ON m.id=r.message_id AND m.chat_id=r.chat_id JOIN chats c ON c.id=m.chat_id LEFT JOIN chat_clears cc ON cc.chat_id=m.chat_id AND cc.user_id=? WHERE r.scope='personal' AND r.reaction_key=? AND (c.user_id_1=? OR c.user_id_2=?) AND COALESCE(m.is_deleted,0)=0 AND (cc.cleared_at IS NULL OR m.created_at>cc.cleared_at) LIMIT 1",[uid,key,uid,uid]);
   const [g]=await db.query("SELECT 1 FROM chat_message_reactions r JOIN group_chat_messages m ON m.id=r.message_id AND m.group_chat_id=r.chat_id JOIN group_chat_members gm ON gm.group_chat_id=m.group_chat_id AND gm.user_id=? LEFT JOIN group_chat_clears cc ON cc.group_chat_id=m.group_chat_id AND cc.user_id=? WHERE r.scope='group' AND r.reaction_key=? AND COALESCE(m.is_deleted,0)=0 AND (cc.cleared_at IS NULL OR m.created_at>cc.cleared_at) LIMIT 1",[uid,uid,key]);allowed=p.length>0||g.length>0;
  }
  if(!allowed)throw fail(404,'Реакция недоступна');
  res.set({'Content-Type':row.mime,'X-Content-Type-Options':'nosniff','Cache-Control':'private,no-store','Content-Security-Policy':"default-src 'none'; sandbox"});res.send(row.image);
 }));
};
module.exports={registerChatActions,isUnicodeReaction,forwardContent,scopeInfo};

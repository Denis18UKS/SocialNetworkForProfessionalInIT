'use strict';
// Community actions: authoritative current account, direction-specific friendship changes,
// and atomic moderation with the existing admin audit journal.
const validId=v=>/^[1-9]\d*$/.test(String(v??''))&&Number.isSafeInteger(Number(v));
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
function installCommunityActions({app,db,verifyToken,notifyClients}){
 const wrap=fn=>async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  try{
   if(!validId(req.user?.id)||req.user?.scope==='admin-desktop')fail(403,'Требуется обычная сессия.');
   const [[u]]=await db.query('SELECT id,role,isBlocked FROM users WHERE id=? LIMIT 1',[req.user.id]);
   if(!u||u.isBlocked==='заблокирован')fail(403,'Аккаунт недоступен.');
   const admin=u.role==='admin'&&req.user.role==='admin'&&req.user.scope!=='platform-guest';
   await fn(req,res,Number(u.id),admin);
  }catch(e){if(!e.status)console.error('Community action:',e.message);if(!res.headersSent)res.status(e.status||500).json({message:e.status?e.message:'Ошибка сервера'});}
 };
 const emit=(uid,other,status)=>{
  try{notifyClients({type:'FRIENDSHIP_CHANGED',data:{targetIds:[uid,other],userId:uid,friendId:other,status}});}catch(e){console.warn('Friendship notification:',e.message);}
 };
 for(const direction of ['incoming','outgoing']){
  app.get(direction==='incoming'?'/friend-requests':'/friend-requests/outgoing',verifyToken,wrap(async(req,res,uid)=>{
   const incoming=direction==='incoming';
   const [rows]=await db.query("SELECT f.user_id,f.friend_id,f.status,u.username AS user_name,u.username AS friend_name,u.user_tag,u.avatar FROM friends f JOIN users u ON u.id=f."+(incoming?'user_id':'friend_id')+" WHERE f."+(incoming?'friend_id':'user_id')+"=? AND f.status='pending' ORDER BY u.username,u.id",[uid]);
   res.json(rows);
  }));
 }
 for(const action of ['accept','reject','cancel']){
  const method=action==='cancel'?'delete':'patch';
  app[method]('/friend-requests/'+action+'/:friendId',verifyToken,wrap(async(req,res,uid)=>{
   if(!validId(req.params.friendId)||Number(req.params.friendId)===uid)fail(400,'Некорректный пользователь.');
   const other=Number(req.params.friendId);
   const from=action==='cancel'?uid:other,to=action==='cancel'?other:uid;
   const sql=action==='accept'?"UPDATE friends SET status='accepted' WHERE user_id=? AND friend_id=? AND status='pending'":"DELETE FROM friends WHERE user_id=? AND friend_id=? AND status='pending'";
   const [result]=await db.query(sql,[from,to]);
   if(!result.affectedRows)fail(404,'Заявка не найдена или уже обработана.');
   const status=action==='accept'?'accepted':'none';
   emit(uid,other,status);
   res.json({message:action==='accept'?'Заявка принята':action==='reject'?'Заявка отклонена':'Заявка отменена',friendshipStatus:status});
  }));
 }
 app.delete('/friends/:friendId',verifyToken,wrap(async(req,res,uid)=>{
  if(!validId(req.params.friendId)||Number(req.params.friendId)===uid)fail(400,'Некорректный пользователь.');
  const other=Number(req.params.friendId);
  const [result]=await db.query("DELETE FROM friends WHERE status='accepted' AND ((user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?))",[uid,other,other,uid]);
  if(!result.affectedRows)fail(404,'Дружба не найдена.');
  emit(uid,other,'none');res.json({message:'Пользователь удалён из друзей',friendshipStatus:'none'});
 }));
 for(const kind of ['answer','comment']){
  const route=kind==='answer'?'/forums/:forumId/answers/:answerId':'/answers/:answerId/comments/:commentId';
  app.delete(route,verifyToken,wrap(async(req,res,uid,admin)=>{
   const p=req.params;
   if(!validId(p.answerId)||!(kind==='answer'?validId(p.forumId):validId(p.commentId)))fail(400,'Некорректный идентификатор.');
   const target=Number(kind==='answer'?p.answerId:p.commentId),parent=Number(kind==='answer'?p.forumId:p.answerId);
   const conn=await db.getConnection();let removedComments=0;
   try{
    await conn.beginTransaction();
    // Lock the parent answer first, including comment deletions, to serialize cascades.
    const [[answer]]=await conn.query('SELECT id,user_id,forum_id FROM forum_answers WHERE id=? FOR UPDATE',[Number(p.answerId)]);
    if(!answer||(kind==='answer'&&Number(answer.forum_id)!==parent))fail(404,'Ответ не найден.');
    let row=answer;
    if(kind==='comment'){
     const [[comment]]=await conn.query('SELECT id,user_id FROM forum_answer_comments WHERE id=? AND answer_id=? FOR UPDATE',[target,parent]);
     if(!comment)fail(404,'Комментарий не найден.');
     row=comment;
    }
    const owner=Number(row.user_id);
    // A guest token never inherits administrator privileges.
    if(owner!==uid&&!admin)fail(403,'Можно удалять только собственные публикации.');
    if(kind==='answer'){
     const [children]=await conn.query('DELETE FROM forum_answer_comments WHERE answer_id=?',[target]);
     removedComments=children.affectedRows;
     await conn.query('DELETE FROM forum_answers WHERE id=? AND forum_id=?',[target,parent]);
    }else{
     await conn.query('DELETE FROM forum_answer_comments WHERE id=? AND answer_id=?',[target,parent]);
    }
    if(admin){
     await conn.query('INSERT INTO admin_desktop_audit (admin_id,action_name,target_type,target_id,details_json) VALUES (?,?,?,?,?)',[uid,'delete_forum_'+kind,'forum_'+kind,String(target),JSON.stringify({ownerId:owner,forumId:Number(answer.forum_id),answerId:Number(answer.id),removedComments})]);
    }
    await conn.commit();
   }catch(e){await conn.rollback();throw e;}finally{conn.release();}
   res.json({ok:true,id:target,removedComments});
  }));
 }
}
module.exports={installCommunityActions,validId};

'use strict';
// Separate from the replaceable Git repository cache. Never writes to either Git provider.
const providers=new Set(['github','gitlab']);
const validId=id=>typeof id==='string'&&/^[0-9]{1,40}$/.test(id);
const sameUser=(a,b)=>Number(a)>0&&Number(a)===Number(b);
const noCache=res=>{res.set('Cache-Control','private, no-store');res.vary('Authorization');};
const fail=(res,status,message)=>res.status(status).json({message});
function isPublicRepo(repo,provider){
 return !!repo&&validId(String(repo.id??''))&&(provider==='github'?repo.private===false:provider==='gitlab'&&repo.visibility==='public');
}
function createRepositoryVisibility(db){
 let schema;
 const ensure=()=>schema||=(async()=>{
  await db.query("CREATE TABLE IF NOT EXISTS sb_hidden_repositories (user_id BIGINT UNSIGNED NOT NULL, provider VARCHAR(10) CHARACTER SET ascii NOT NULL, external_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, hidden_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,provider,external_id)) ENGINE=InnoDB");
  await db.query("CREATE TABLE IF NOT EXISTS sb_repository_public_sync (user_id BIGINT UNSIGNED NOT NULL, provider VARCHAR(10) CHARACTER SET ascii NOT NULL, provider_username VARCHAR(255) NOT NULL, synced_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY(user_id,provider)) ENGINE=InnoDB");
 })().catch(e=>{schema=null;throw e;});
 async function verified(user,provider,username){
  await ensure();
  const [rows]=await db.query('SELECT provider_username FROM sb_repository_public_sync WHERE user_id=? AND provider=?',[user,provider]);
  return rows.length>0&&String(rows[0].provider_username)===String(username);
 }
 async function markVerified(user,provider,username){
  await ensure();
  await db.query('INSERT INTO sb_repository_public_sync(user_id,provider,provider_username) VALUES(?,?,?) ON DUPLICATE KEY UPDATE provider_username=VALUES(provider_username),synced_at=CURRENT_TIMESTAMP',[user,provider,username]);
 }
 async function decorate(owner,provider,repositories,viewer){
  await ensure();
  const [rows]=await db.query('SELECT external_id FROM sb_hidden_repositories WHERE user_id=? AND provider=?',[owner,provider]);
  const hidden=new Set(rows.map(r=>String(r.external_id)));
  const self=sameUser(owner,viewer);
  return repositories.filter(r=>validId(String(r.externalId??''))).filter(r=>self||!hidden.has(String(r.externalId))).map(r=>({...r,hidden:self&&hidden.has(String(r.externalId))}));
 }
 async function change(owner,provider,id,hidden){
  if(!providers.has(provider)||!validId(id)||typeof hidden!=='boolean')return 400;
  await ensure();
  const [rows]=await db.query('SELECT repo_external_id FROM repositories WHERE user_id=? AND provider=? AND repo_external_id=? LIMIT 1',[owner,provider,id]);
  if(!rows.length)return 404;
  if(hidden)await db.query('INSERT INTO sb_hidden_repositories(user_id,provider,external_id) VALUES(?,?,?) ON DUPLICATE KEY UPDATE hidden_at=CURRENT_TIMESTAMP',[owner,provider,id]);
  else await db.query('DELETE FROM sb_hidden_repositories WHERE user_id=? AND provider=? AND external_id=?',[owner,provider,id]);
  return 200;
 }
 function install({app,auth,getUserForGithubUsername,getRepositoriesForUser,axios,githubHeaders,githubRoutes}){
  app.put('/profile/repositories/visibility',auth,async(req,res)=>{
   noCache(res);
   try{
    const uid=Number(req.user?.id||req.userId||0);
    if(!Number.isSafeInteger(uid)||uid<1||req.user?.scope==='admin-desktop')return fail(res,403,'Требуется обычный аккаунт.');
    const [users]=await db.query('SELECT id,isBlocked FROM users WHERE id=? LIMIT 1',[uid]);
    if(!users.length||users[0].isBlocked==='заблокирован')return fail(res,403,'Аккаунт недоступен.');
    const {provider,externalId,hidden}=req.body||{};
    const status=await change(uid,provider,externalId,hidden);
    if(status!==200)return fail(res,status,status===404?'Репозиторий не найден в вашем профиле. Обновите список.':'Некорректные данные.');
    res.json({provider,externalId,hidden});
   }catch(e){console.error('Repository visibility update:',e.message);return fail(res,503,'Не удалось сохранить видимость.');}
  });
  // Protect legacy raw list, archive download and the later branches/commits/contents handlers.
  app.use('/github',auth,async(req,res,next)=>{
   noCache(res);
   try{
    const uid=Number(req.user?.id||req.userId||0);
    if(!Number.isSafeInteger(uid)||uid<1||req.user?.scope==='admin-desktop')return fail(res,403,'Требуется обычный аккаунт.');
    const m=/^\/repos\/([^/]+)(?:\/([^/]+)(?:\/.*)?)?\/?$/i.exec(req.path);
    if(!m||!['GET','HEAD'].includes(req.method))return fail(res,404,'Маршрут не найден.');
    let username,repoName;
    try{username=decodeURIComponent(m[1]);repoName=m[2]?decodeURIComponent(m[2]):null;}catch{return fail(res,400,'Некорректный адрес.');}
    if(!/^[a-z0-9-]{1,39}$/i.test(username)||repoName&&!/^[a-z0-9_.-]{1,100}$/i.test(repoName))return fail(res,404,'Репозиторий не найден.');
    const owner=await getUserForGithubUsername(username);
    if(!owner)return fail(res,404,'Профиль не найден.');
    const repos=await getRepositoriesForUser(owner.id,'github',owner.github_username);
    const allowed=await decorate(owner.id,'github',repos,uid);
    if(repoName){
     const found=allowed.find(r=>String(r.name).toLowerCase()===repoName.toLowerCase());
     if(!found)return fail(res,404,'Репозиторий не найден.');
     // Even the server's own GitHub credential must not expose a repo made private upstream.
     let metadata;
     try{metadata=(await axios.get('https://api.github.com/repos/'+encodeURIComponent(username)+'/'+encodeURIComponent(repoName),{headers:githubHeaders,timeout:10000})).data;}
     catch(e){return fail(res,e.response?.status===404?404:503,'Репозиторий недоступен.');}
     if(!isPublicRepo(metadata,'github')||String(metadata.id)!==String(found.externalId))return fail(res,404,'Репозиторий не найден.');
    }else{
     const ids=new Set(allowed.map(r=>String(r.externalId)));
     const original=res.json.bind(res);
     res.json=data=>original(Array.isArray(data)?data.filter(r=>isPublicRepo(r,'github')&&ids.has(String(r.id))):data);
    }
    return next();
   }catch(e){console.error('Repository visibility guard:',e.message);return fail(res,503,'Не удалось проверить доступ к репозиторию.');}
  },githubRoutes);
 }
 return {ensure,verified,markVerified,decorate,change,install};
}
module.exports={createRepositoryVisibility,isPublicRepo};

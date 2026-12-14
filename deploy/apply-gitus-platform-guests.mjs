import fs from 'node:fs';
const backend=process.argv[2]||'backend/server.production.js';
const p='src/pages/MyProfile.tsx',v='src/pages/UsersProfiles.tsx',a='src/App.tsx',side='src/components/AppSidebar.tsx',auth='src/pages/AuthContext.tsx',lk='backend/livekit-calls.cjs',cp='backend/cparty-guests.cjs';
const login='src/pages/Login.tsx';
const read=f=>fs.readFileSync(f,'utf8');
const out=new Map();
const replace=(s,x,y)=>{if(s.split(x).length!==2)throw Error('Missing/ambiguous integration: '+x.slice(0,120));return s.replace(x,y);};
let b=read(backend);
if(!b.includes('GITUS_PLATFORM_GUESTS_V1')){
 // Place gate before all authenticated endpoints, after the database pool.
 const start=b.indexOf('const db = mysql.createPool({'),end=b.indexOf('\n});',start);
 if(start<0||end<0)throw Error('Database pool integration not found');
 b=b.slice(0,end+4)+'\n// GITUS_PLATFORM_GUESTS_V1\nconst platformGuests=require("./platform-guests.cjs").createPlatformGuests({app,db,bcrypt,transporter,axios,wss});\napp.use(platformGuests.gate);\nplatformGuests.routes();\n'+b.slice(end+4);
 if(b.includes("app.use('/github', githubRoutes);"))throw Error('Install repository visibility update first');
 const wsStart="ws.on('message', (message) => {";
 b=replace(b,wsStart,"ws.on('message', async (message) => {");
 const token='const decoded = jwt.verify(payload.token, process.env.JWT_SECRET);';
 if(b.split(token).length!==3)throw Error('Unexpected WebSocket authentication');
 b=b.replaceAll(token,token+'\n                if(decoded.scope==="platform-guest"){if(!await platformGuests.active(decoded)){ws.close(4003,"Guest access ended");return;}ws.platformGuest=decoded;}else if(ws.platformGuest){ws.close(4003,"Reconnect required");return;}');
 b=b.replace(/if \(payload\.type\?\.startsWith\('CALL_'\) && ws\.userId\) \{/,'if (payload.type?.startsWith("CALL_") && ws.platformGuest) return;\n            if (payload.type?.startsWith(\'CALL_\') && ws.userId) {');
 const profile='const profile = user[0];';
 if(b.split(profile).length!==3)throw Error('Unexpected profile routes');
 b=b.replaceAll(profile,profile+'\n        const guestProfile=await platformGuests.profile(profile,req.user.id);\n        if(guestProfile){res.set("Cache-Control","private, no-store");return res.json(guestProfile);}');
 const guard="const validPassword = await bcrypt.compare(password, users[0].password);";
 b=replace(b,'FROM users WHERE id != ? ',"FROM users WHERE id != ? AND NOT EXISTS (SELECT 1 FROM sb_guest_accounts g JOIN sb_guest_invites i ON i.id=g.invite_id WHERE g.user_id=users.id AND g.converted=0 AND (g.revoked=1 OR i.revoked=1 OR g.expires<=UNIX_TIMESTAMP() OR i.expires<=UNIX_TIMESTAMP() OR users.isBlocked='заблокирован')) ");
 b=replace(b,guard,"if(await platformGuests.isGuestAccount(users[0].id))return res.status(403).json({message:'Временный аккаунт: используйте гостевую сессию.'});\n        "+guard);
}
out.set(backend,b);
let loginPage=read(login);if(!loginPage.includes('export const ITBirdRules'))loginPage=replace(loginPage,'const ITBirdRules = () => (','export const ITBirdRules = () => (');out.set(login,loginPage);
for(const f of [p,v]){
 let s=read(f);
 if(!s.includes('GITUS_PLATFORM_GUEST_PROFILE_V1')){
  s='// GITUS_PLATFORM_GUEST_PROFILE_V1\n'+s;
  if(!s.includes('guestPreview?: boolean;'))s=replace(s,'interface Repository {','interface Repository {\n  guestPreview?: boolean;');
  if(!s.includes('guest?: boolean;'))s=replace(s,'interface User {','interface User {\n  guest?: boolean;');
  if(!s.includes('guest_github_username?: string|null;'))s=replace(s,'interface User {','interface User {\n  guest_github_username?: string|null;');
  s=s.replace('{provider === "github" && (','{provider === "github" && !repo.guestPreview && (');
  const title='<CardTitle className="text-2xl">{user.username}</CardTitle>';
  s=replace(s,title,title+'\n                  {user.guest&&<p className="text-xs text-muted-foreground">Временный гость{user.guest_github_username?" · GitHub: "+user.guest_github_username+" (не подтверждён)":""}</p>}');
  if(f===p){
   s=replace(s,'import React, { useState, useEffect } from "react";','import React, { useState, useEffect } from "react";\nimport { Link } from "react-router-dom";');
   s=replace(s,'{user.guest&&<p','{user.guest&&<Link className="text-sm text-primary underline" to="/guest/account">Управление гостевой сессией / регистрация</Link>}\n                  {user.guest&&<p');
   if(!s.includes('GITUS_REPOSITORY_LIST_UI_V2')){
   const btn='<Button type="button" size="sm" variant="outline" className="gap-2" disabled={visibilityBusy||!repo.externalId}';
   if(!s.includes(btn))throw Error('Repository visibility update missing in owner profile');
   s=s.replace(btn,'{!repo.guestPreview&&'+btn);
   s=replace(s,'{repo.hidden?"Показать":"Скрыть"}</Button>','{repo.hidden?"Показать":"Скрыть"}</Button>}');
   s=s.replace('<span className={"mt-1 inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs "+(repo.hidden?', '{!repo.guestPreview&&<span className={"mt-1 inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs "+(repo.hidden?');
   s=replace(s,'{repo.hidden?"Скрыт в SocialBird":"Публичный в SocialBird"}</span>','{repo.hidden?"Скрыт в SocialBird":"Публичный в SocialBird"}</span>}');
   }
  }
 }
 out.set(f,s);
}
let app=read(a);
if(!app.includes('GITUS_PLATFORM_GUEST_ROUTES_V1')){
 app='// GITUS_PLATFORM_GUEST_ROUTES_V1\nimport PlatformGuestEntry, {PlatformGuestAccount,PlatformGuestGuard} from "./pages/PlatformGuest";\n'+app;
 app=replace(app,'<Route path="/register" element={<Register />} />','<Route path="/register" element={<Register />} />\n                <Route path="/invite" element={<PlatformGuestEntry />} />\n                <Route path="/guest/account" element={<PlatformGuestAccount />} />');
 app=replace(app,'<RealtimeNotifications />','<PlatformGuestGuard />\n      <RealtimeNotifications />');
}
out.set(a,app);
let sidebar=read(side);
if(!sidebar.includes('GITUS_PLATFORM_GUEST_SIDEBAR_V1')){
 sidebar='// GITUS_PLATFORM_GUEST_SIDEBAR_V1\n'+sidebar;
 sidebar=replace(sidebar,'const authItems: NavItem[] = [','const authItems: NavItem[] = [\n    ...(role==="guest"?[{title:"Гостевая сессия",url:"/guest/account",icon:User}]:[]),');
}
out.set(side,sidebar);
let ac=read(auth);
if(!ac.includes('GITUS_PLATFORM_GUEST_AUTH_V1')){
 ac='// GITUS_PLATFORM_GUEST_AUTH_V1\nimport { apiUrl } from "@/lib/settings";\n'+ac;
 ac=replace(ac,'localStorage.removeItem("token");','const guestToken=localStorage.getItem("role")==="guest"?localStorage.getItem("token"):null;\n        if(guestToken)void fetch(apiUrl("/guest/leave"),{method:"POST",keepalive:true,headers:{Authorization:"Bearer "+guestToken}}).catch(()=>{});\n        localStorage.removeItem("token");');
}
out.set(auth,ac);
if(fs.existsSync(lk)){
 let l=read(lk);
 if(!l.includes('GITUS_PLATFORM_GUEST_CALLS_V1')){
  l=replace(l,'const calls = new Map(), busy = new Map(), lastStart = new Map();','// GITUS_PLATFORM_GUEST_CALLS_V1\n  const calls = new Map(), busy = new Map(), lastStart = new Map();\n  const guestAllowed=async(id)=>{const [rows]=await db.query("SELECT g.revoked,g.converted,g.expires,i.revoked AS invite_revoked,i.expires AS invite_expires,u.isBlocked,u.role FROM sb_guest_accounts g JOIN sb_guest_invites i ON i.id=g.invite_id LEFT JOIN users u ON u.id=g.user_id WHERE g.user_id=?",[id]);const g=rows[0];return !g||Number(g.converted)===1||(!Number(g.revoked)&&!Number(g.invite_revoked)&&g.isBlocked!=="заблокирован"&&g.role==="user"&&Math.min(Number(g.expires),Number(g.invite_expires))>Math.floor(Date.now()/1000));};');
  l=replace(l,'await checkMembership(c,id);','await checkMembership(c,id);\n    if(!await guestAllowed(id))throw fail(403,"Гостевая сессия завершена.");');
  l=replace(l,'if(!c.ready)continue;','if(!c.ready)continue;\n        for(const [id,state] of c.members)if(state!=="left"&&!await guestAllowed(id))await leave(c,id);\n        if(!calls.has(c.id))continue;');
 }
 out.set(lk,l);
}
if(fs.existsSync(cp)){
 let c=read(cp);
 if(!c.includes('GITUS_PLATFORM_GUEST_STREAM_V1')){
  const pattern=/if\(p\.scope==='cparty-stream'&&p\.room===String\(room\.id\)&&p\.inv===digest\(room\.invite_token\)&&\/\^\\d\+\$\/\.test\(p\.uid\)\)return true;/;
  if(!pattern.test(c))throw Error('Unexpected cinema member stream authorization');
  c=c.replace(pattern,`if(p.scope==='cparty-stream'&&p.room===String(room.id)&&p.inv===digest(room.invite_token)&&/^\\d+$/.test(p.uid)){
    // GITUS_PLATFORM_GUEST_STREAM_V1: check temporary accounts and room permissions on every range.
    const [rows]=await db.query('SELECT g.revoked,g.converted,g.expires,i.revoked AS invite_revoked,i.expires AS invite_expires,u.isBlocked,u.role FROM sb_guest_accounts g JOIN sb_guest_invites i ON i.id=g.invite_id LEFT JOIN users u ON u.id=g.user_id WHERE g.user_id=?',[p.uid]);
    const g=rows[0];
    if(!g||Number(g.converted))return true;
    if(Number(g.revoked)||Number(g.invite_revoked)||g.isBlocked==='заблокирован'||g.role!=='user'||Math.min(Number(g.expires),Number(g.invite_expires))<=Math.floor(Date.now()/1000)||!Number((await settings(db,room.id)).allow_guests))return false;
    const timer=setInterval(async()=>{try{const [a]=await db.query('SELECT g.revoked,g.converted,g.expires,i.revoked AS invite_revoked,i.expires AS invite_expires,u.isBlocked,u.role FROM sb_guest_accounts g JOIN sb_guest_invites i ON i.id=g.invite_id LEFT JOIN users u ON u.id=g.user_id WHERE g.user_id=?',[p.uid]);const v=a[0];if(!v||(!Number(v.converted)&&(Number(v.revoked)||Number(v.invite_revoked)||v.isBlocked==='заблокирован'||v.role!=='user'||Math.min(Number(v.expires),Number(v.invite_expires))<=Math.floor(Date.now()/1000)||!Number((await settings(db,room.id)).allow_guests))))res.destroy();}catch{res.destroy();}},5000);timer.unref();res.once('close',()=>clearInterval(timer));return true;
   }`);
 }
 out.set(cp,c);
}
for(const [f,s] of out)fs.writeFileSync(f,s);
console.log('Platform guest access integrated');

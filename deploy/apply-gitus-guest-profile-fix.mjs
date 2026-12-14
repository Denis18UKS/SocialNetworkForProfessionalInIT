import fs from 'node:fs';
const backend=process.argv[2]||'backend/server.production.js';
const files=[backend,'src/pages/MyProfile.tsx','src/pages/UsersProfiles.tsx','src/pages/EditProfile.tsx','src/pages/PlatformGuest.tsx'];
const swap=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Missing/ambiguous: '+a.slice(0,100));return s.replace(a,()=>b);};
const out=files.map(f=>[f,fs.readFileSync(f,'utf8')]);
for(const pair of out){
 let [f,s]=pair;if(s.includes('GITUS_GUEST_PROFILE_FIX_V2'))continue;
 if(f===backend){
  if(!s.includes('GITUS_PLATFORM_GUESTS_V1'))throw Error('Install platform guests first');
  const helper="const cleanProfileSkills=value=>typeof value==='string'?value.split(/[,;\\n]+/).map(x=>x.trim()).filter(x=>x&&!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(x)).join(', '):'';\n";
  s=swap(s,'const platformGuests=require(',helper+'const platformGuests=require(');
  s=s.replaceAll('const profile = user[0];','const profile = user[0];\n        profile.skills=cleanProfileSkills(profile.skills);');
  s=swap(s,"if (skills) updateFields.push('skills = ?'), values.push(skills);","if (skills !== undefined) updateFields.push('skills = ?'), values.push(cleanProfileSkills(skills));");
  s=swap(s,"app.put('/profile/update', verifyToken, upload.single('avatar'),","app.put('/profile/update', verifyToken, (req,res,next)=>req.user.scope==='platform-guest'?res.status(403).json({message:'Редактирование недоступно гостям'}):next(), upload.single('avatar'),");
  s=swap(s,"app.delete('/profile/avatar', verifyToken,","app.delete('/profile/avatar', verifyToken, (req,res,next)=>req.user.scope==='platform-guest'?res.status(403).json({message:'Редактирование недоступно гостям'}):next(),");
 }else if(f.endsWith('MyProfile.tsx')||f.endsWith('UsersProfiles.tsx')){
  s='import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";\nimport { assetUrl } from "@/lib/settings";\n'+s;
  const pattern=/<img\s+src=\{user\.avatar \? [\s\S]*?className="w-20 h-20 rounded-full object-cover border-4 border-\[#6E59A5\]\/20"\s*\/>/;
  if(!pattern.test(s))throw Error('Profile avatar not found');
  s=s.replace(pattern,'<Avatar className="w-20 h-20 border-4 border-primary/20"><AvatarImage src={user.avatar?assetUrl(user.avatar):undefined} alt="" className="object-cover"/><AvatarFallback className="bg-primary/15 text-primary text-2xl font-semibold">{user.username.trim().charAt(0).toUpperCase()||"U"}</AvatarFallback></Avatar>');
  s=swap(s,'{user.skills || "Навыки не указаны"}','{(user.skills||"").split(/[,;\\n]+/).map(x=>x.trim()).filter(x=>x&&!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(x)).join(", ") || "Навыки не указаны"}');
  if(f.endsWith('MyProfile.tsx')){
   s=swap(s,'<CardTitle className="text-2xl">{user.username}</CardTitle>','<CardTitle className="text-2xl">{user.username}</CardTitle>\n                  {user.user_tag&&<p className="text-sm text-muted-foreground">@{user.user_tag}</p>}');
   s=s.replace(/<LiquidButton\s+text="Редактировать профиль"[\s\S]*?\/>/,m=>'{user.guest?<span title="Редактирование профиля недоступно в гостевом режиме"><Button disabled className="pointer-events-none" variant="outline">Редактировать профиль</Button></span>:'+m+'}');
  }
 }else if(f.endsWith('EditProfile.tsx')){
  s='import { Navigate } from "react-router-dom";\n'+s;
  s=swap(s,'const EditProfile = () => {','const EditProfileForm = () => {');
  s=swap(s,'export default EditProfile;','export default function EditProfile(){return localStorage.getItem("role")==="guest"?<Navigate to="/profile" replace/>:<EditProfileForm/>;}');
  s=swap(s,'setSkills(user.skills || "");','setSkills((user.skills||"").split(/[,;\\n]+/).map((x:string)=>x.trim()).filter((x:string)=>x&&!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(x)).join(", "));');
  s=swap(s,'<Input value={skills} onChange=','<Input name="profile-skills" autoComplete="off" value={skills} onChange=');
 }else{
  s=s.replace('maxLength={32} required autoComplete="nickname"','maxLength={27} pattern="[A-Za-z0-9_]{2,27}" required autoComplete="nickname"');
  s=swap(s,'type Guest={nickname:string;','type Guest={needsRepair?:boolean;nickname:string;');
  s=swap(s,'try{await request("/guest/me",undefined,true);}','try{const data=await request("/guest/me",undefined,true);if(data.needsRepair&&window.location.pathname!=="/guest/account")navigate("/guest/account",{replace:true});}');
  s=swap(s,'const {role,logout}=useAuth();\n const [guest,','const {role,logout,login}=useAuth();\n const [repairNick,setRepairNick]=useState(""),[repairGithub,setRepairGithub]=useState("");\n const [guest,');
  s=swap(s,'setGuest(d);setUsername(d.nickname);','setGuest(d);setUsername(d.nickname);setRepairNick(d.nickname);setRepairGithub(d.github||"");');
  s=swap(s,'<h2 className="font-semibold">Создать постоянный аккаунт</h2>','{guest?.needsRepair&&<form className="space-y-2 rounded-lg border p-3" onSubmit={async e=>{e.preventDefault();setError("");setBusy(true);try{const d=await request("/guest/repair",{nickname:repairNick,github:repairGithub},true);login(d.token,"guest");window.location.replace("/profile");}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}}><p>Имя или GitHub уже заняты либо ник не соответствует формату. Выберите другие данные. Переписки сохранятся.</p><Input value={repairNick} onChange={e=>setRepairNick(e.target.value)} minLength={2} maxLength={27} pattern="[A-Za-z0-9_]{2,27}" required/><Input value={repairGithub} onChange={e=>setRepairGithub(e.target.value)} placeholder="GitHub (необязательно)"/><Button disabled={busy} type="submit">Исправить данные</Button></form>}\n  <h2 className="font-semibold">Создать постоянный аккаунт</h2>');
 }
 pair[1]='// GITUS_GUEST_PROFILE_FIX_V2\n'+s;
}
for(const [f,s] of out)fs.writeFileSync(f,s);
console.log('Guest profile fixes applied');

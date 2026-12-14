import fs from 'node:fs';
const marker='GITUS_COMMUNITY_UI_V1';
const paths=['src/pages/Users.tsx','src/pages/Forum.tsx','src/pages/Answers.tsx'];
const swap=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Missing/ambiguous '+a.slice(0,100));return s.replace(a,()=>b);};
const section=(s,a,b,fn)=>{const x=s.indexOf(a),y=s.indexOf(b,x+a.length);if(x<0||y<0)throw Error('Missing section '+a);return s.slice(0,x)+fn(s.slice(x,y))+s.slice(y);};
const errorLine='if (!response.ok) { const data=await response.json().catch(()=>null); throw new Error(data?.message || (response.status===401?"Сессия истекла. Войдите снова.":response.status===429?"Лимит публикаций достигнут. Попробуйте позже.": "Не удалось выполнить запрос ("+response.status+")")); }';
function users(s){
 s='import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";\nimport { assetUrl } from "@/lib/settings";\n'+s;
 s=swap(s,'const Users: React.FC = () => {','const cleanSkills=(value:string|null)=>(value||"").split(/[,;\\n]+/).map(x=>x.trim()).filter(x=>x&&!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(x)).join(", ");\nconst Users: React.FC = () => {');
 s=swap(s,'const matchesSearch =','const skills=cleanSkills(user.skills);\n        const matchesSearch =');
 s=swap(s,'(user.skills && user.skills.toLowerCase().includes(searchQuery.toLowerCase()));','skills.toLowerCase().includes(searchQuery.toLowerCase());');
 s=swap(s,'filterNoSkills ? user.skills !== null && user.skills.trim() !== "" : true','filterNoSkills ? Boolean(skills) : true');
 s=s.replace('navigate('+'\x60/users-profiles/$'+'{username}\x60'+');','navigate("/users-profiles/"+encodeURIComponent(username));');
 s=section(s,'<div className="grid gap-4 sm:grid-cols-1 md:grid-cols-2">','                    ) : (',part=>{
  if(!part.includes('removeFriend(user.id)')||!part.includes('openProfile(user.username)'))throw Error('User action anchors missing');
  return ['<div className="grid min-w-0 gap-3 md:grid-cols-2">',
  '{filteredUsers.map(user=>(<motion.article key={user.id} initial={{opacity:0,y:6}} animate={{opacity:1,y:0}} className="min-w-0 overflow-hidden rounded-xl border border-border/80 bg-card transition-colors hover:border-primary/30">',
  '<div className="flex items-start gap-3 p-3 sm:p-4">',
  '<div className="relative shrink-0"><Avatar className="h-11 w-11 border border-border"><AvatarImage src={user.avatar?assetUrl(user.avatar):undefined} alt="" className="object-cover"/><AvatarFallback className="bg-primary/15 font-semibold text-primary">{user.username.trim().charAt(0).toUpperCase()||"U"}</AvatarFallback></Avatar><span aria-label={user.isOnline?"Онлайн":"Офлайн"} className={"absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-card "+(user.isOnline?"bg-emerald-500":"bg-muted-foreground")}/></div>',
  '<div className="min-w-0 flex-1"><button type="button" onClick={()=>openProfile(user.username)} className="max-w-full break-all text-left text-sm font-semibold text-foreground hover:text-primary hover:underline sm:text-base">{user.username}</button><p className="mt-0.5 text-xs text-muted-foreground">{user.isOnline?"Онлайн":"Офлайн"}</p><p className="mt-1 break-words text-xs text-muted-foreground">{cleanSkills(user.skills)||"Навыки не указаны"}</p></div></div>',
  '<div className="flex flex-wrap items-center gap-1 border-t border-border/60 px-2 py-1.5 sm:px-3"><Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2.5 text-xs" onClick={()=>openProfile(user.username)}><User className="h-4 w-4"/>Профиль</Button>',
  '{(user.friendshipStatus==="none"||user.friendshipStatus==="declined")?<Button size="sm" variant="secondary" className="ml-auto h-8 gap-1.5 px-2.5 text-xs" onClick={()=>addFriend(user.id)}><UserPlus className="h-4 w-4"/>Добавить</Button>:user.friendshipStatus==="pending"?<Button size="sm" variant="ghost" disabled className="ml-auto h-8 gap-1.5 px-2.5 text-xs"><Clock className="h-4 w-4"/>Заявка отправлена</Button>:user.friendshipStatus==="accepted"?<Button size="sm" variant="ghost" className="ml-auto h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-destructive" onClick={()=>removeFriend(user.id)}><UserMinus className="h-4 w-4"/>Удалить из друзей</Button>:null}</div>',
  '</motion.article>))}</div>\n'].join('\n');
 });
 return s;
}
function forum(s){
 s=s.replace(/^\s*const userId = localStorage.getItem\('userId'\);\r?\n/m,'');
 s=section(s,'        const currentUserId = ','        try {',()=> '');
 s=s.replace(/^\s*user_id: currentUserId,\r?\n/m,'\n');
 s=s.replaceAll('if (!response.ok) throw new Error('+ '\x60HTTP error: $'+'{response.status}\x60'+');',errorLine);
 s=swap(s,"currentUser &&\n        (currentUser.role === 'admin' || currentUser.id === question.user_id);","currentUser && currentUser.role !== 'guest' &&\n        (currentUser.role === 'admin' || Number(currentUser.id) === Number(question.user_id));");
 s=s.replace('className="flex items-center justify-between"','className="flex flex-wrap items-center justify-between gap-3"');
 // Locate the question list by its map expression, independent of CSS and indentation.
 const map=/\{\s*questions\s*\.\s*map\s*\(/.exec(s);
 if(!map)throw Error('Forum question map not found');
 const before=s.slice(0,map.index);
 const wrappers=[...before.matchAll(/<div\b[^<>]*>\s*$/g)];
 const wrapper=wrappers.at(-1);
 if(!wrapper)throw Error('Forum question list wrapper not found');
 const after=s.slice(map.index);
 const ending=/\)\s*\)\s*\}\s*<\/div\s*>/.exec(after);
 if(!ending)throw Error('Forum question list closing wrapper not found');
 const start=wrapper.index,end=map.index+ending.index+ending[0].length;
 const original=s.slice(start,end);
 if(!original.includes('questions.map')||!original.includes('setSelectedQuestion(q)'))throw Error('Unexpected forum list structure');
 s=s.slice(0,start)+((part)=>{
  if(!part.includes('handleCloseQuestion(q.id)')||!part.includes('handleDeleteQuestion(q.id)'))throw Error('Forum actions missing');
  return ['<div className="space-y-2.5">',
  '{questions.length===0&&<div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Пока нет вопросов. Создайте первый вопрос.</div>}',
  '{questions.map(q=>(<motion.article key={q.id} initial={{opacity:0,y:6}} animate={{opacity:1,y:0}} className="min-w-0 rounded-xl border border-border/80 bg-card transition-colors hover:border-primary/30">',
  '<div className="flex items-start gap-3 p-3 sm:p-4"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40 text-muted-foreground"><MessageSquare className="h-[18px] w-[18px]"/></div>',
  '<div className="min-w-0 flex-1"><div className="flex flex-wrap items-start gap-x-3 gap-y-1"><button type="button" onClick={()=>setSelectedQuestion(q)} className="min-w-0 flex-1 break-words text-left text-base font-semibold text-foreground hover:text-primary hover:underline">{q.title}</button><Badge variant="outline" className={q.status==="решён"?"shrink-0 border-emerald-500/30 text-emerald-500":"shrink-0 border-primary/30 text-primary"}>{q.status==="решён"?"Решён":"Открыт"}</Badge></div>',
  '<p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{textWithoutCodeBlocks(q.description)||q.description}</p><div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/15 font-semibold text-primary">{(q.user||"А").charAt(0).toUpperCase()}</span><span className="font-medium text-foreground">{q.user||"Аноним"}</span><span>·</span><time>{new Date(q.created_at).toLocaleDateString("ru-RU")}</time></div></div></div>',
  '<div className="flex flex-wrap items-center gap-1 border-t border-border/60 px-2 py-1.5 sm:px-3"><Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2.5 text-xs" onClick={()=>setSelectedQuestion(q)}>Открыть вопрос</Button><Button size="sm" variant="secondary" className="h-8 gap-1.5 px-2.5 text-xs" onClick={()=>navigate("/forums/"+q.id+"/answers")}><MessageSquare className="h-4 w-4"/>Ответы</Button><div className="ml-auto flex flex-wrap gap-1">',
  '{canResolveQuestion(q)&&<Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2.5 text-xs" onClick={()=>handleCloseQuestion(q.id)}><Check className="h-4 w-4"/>Решён</Button>}{canDeleteQuestion()&&<Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-destructive" onClick={()=>handleDeleteQuestion(q.id)}><Trash2 className="h-4 w-4"/>Удалить</Button>}</div></div></motion.article>))}</div>\n\n'].join('\n');
 })(original)+s.slice(end);
 return s;
}
function answers(s){
 s=s.replace(/^\s*const userId = localStorage.getItem\('userId'\);\r?\n/m,'').replace(/^\s*const username = localStorage.getItem\('username'\) \|\| 'You';\r?\n/m,'');
 s=swap(s,"    const token = localStorage.getItem('token');","    const [publishing,setPublishing]=useState(false);\n    const token = localStorage.getItem('token');");
 s=s.replaceAll('if (!token || !userId) {','if (!token) {').replaceAll('title: "Error",','title: "Ошибка",').replaceAll('description: "You must be logged in",','description: "Для публикации необходимо войти в аккаунт",').replace('description: "Answer cannot be empty",','description: "Ответ не может быть пустым",').replace('description: "Comment cannot be empty",','description: "Комментарий не может быть пустым",');
 s=s.replaceAll('if (!response.ok) throw new Error('+ '\x60HTTP error: $'+'{response.status}\x60'+');',errorLine);
 s=swap(s,'                user: username,\n                user_id: Number(userId),\n','');
 for(const [a,b] of [['const addAnswer = async () => {','const addComment = async () => {'],['const addComment = async () => {','const formatDateTime = ']]){
  s=section(s,a,b,part=>{part=part.replace(a,a+'\n        if(publishing)return;').replace('        try {','        setPublishing(true);\n        try {');let end=part.lastIndexOf('        }\n    };');if(end<0)throw Error('Missing publish finally');return part.slice(0,end)+'        } finally {setPublishing(false);}\n    };'+part.slice(end+'        }\n    };'.length);});
 }
 s=swap(s,'<Button onClick={addAnswer}>','<Button disabled={publishing||!newAnswer.trim()} onClick={addAnswer}>');
 s=swap(s,'<Button onClick={addComment}>','<Button disabled={publishing||!newComment.text.trim()} onClick={addComment}>');
 s=s.replace('className="shadow-sm"','className="rounded-xl border-border/80 bg-card shadow-none"').replace('className="pb-2"','className="p-3 pb-2 sm:p-4 sm:pb-2"').replace('<CardContent>','<CardContent className="px-3 pb-3 sm:px-4 sm:pb-4">').replace('hover:bg-gray-50 dark:hover:bg-gray-800','hover:bg-muted/50').replace('className="space-y-6">\n                    {answers.length','className="space-y-3">\n                    {answers.length');
 return s;
}
const results=paths.map((path,i)=>{const s=fs.readFileSync(path,'utf8');return [path,s.includes(marker)?s:'// '+marker+'\n'+[users,forum,answers][i](s)];});
for(const [path,s] of results)fs.writeFileSync(path,s);
console.log(marker+' applied');

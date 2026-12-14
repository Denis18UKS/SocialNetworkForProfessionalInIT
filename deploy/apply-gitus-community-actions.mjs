import fs from 'node:fs';
const backend=process.argv[2]||'backend/server.production.js';
const guest='backend/platform-guests.cjs',answers='src/pages/Answers.tsx';
const mark='GITUS_COMMUNITY_ACTIONS_V1';
const swap=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Missing/ambiguous: '+a.slice(0,120));return s.replace(a,()=>b);};
let b=fs.readFileSync(backend,'utf8'),g=fs.readFileSync(guest,'utf8'),a=fs.readFileSync(answers,'utf8');
if(!b.includes(mark)){
 const expected=['/friends/:friendId','/friend-requests','/friend-requests/accept/:friendId','/friend-requests/reject/:friendId'];
 const declarations=[...b.matchAll(/app\.(get|post|patch|put|delete|use)\(\s*['"]([^'"]+)['"]/g)];
 const legacy=declarations.filter(m=>expected.includes(m[2]));
 if(legacy.length!==4||new Set(legacy.map(m=>m[2])).size!==4)throw Error('Existing friendship routes not recognized');
 const start=Math.min(...legacy.map(m=>m.index));
 const end=declarations.find(m=>m.index>Math.max(...legacy.map(x=>x.index)))?.index;
 const registration='// '+mark+'\nrequire("./community-actions.cjs").installCommunityActions({app,db,verifyToken,notifyClients});\n\n';
 // If the live server has extra routes between these handlers, keep them and
 // register the stricter handlers first rather than removing unrelated code.
 const contiguous=end!==undefined&&declarations.filter(m=>m.index>=start&&m.index<end).every(m=>expected.includes(m[2]));
 b=contiguous?b.slice(0,start)+registration+b.slice(end):b.slice(0,start)+registration+b.slice(start);
 if(!b.includes('SELECT a.id, a.user_id, a.answer, a.created_at, u.username AS user'))b=swap(b,'SELECT a.id, a.answer, a.created_at, u.username AS user','SELECT a.id, a.user_id, a.answer, a.created_at, u.username AS user');
 if(!b.includes('SELECT c.id, c.user_id, c.comment, c.created_at, u.username AS user'))b=swap(b,'SELECT c.id, c.comment, c.created_at, u.username AS user','SELECT c.id, c.user_id, c.comment, c.created_at, u.username AS user');
}
if(!g.includes(mark)){
 g=swap(g,"if(!READ.test(path))fail(403,'Этот раздел недоступен гостям.');","if(path!=='/friend-requests/outgoing'&&!READ.test(path))fail(403,'Этот раздел недоступен гостям.');");
 const anchor="   if(method==='POST'&&(/^\\/forums";
 const i=g.indexOf(anchor);
 if(i<0)throw Error('Guest forum quota anchor missing');
 const add=[
 '   // '+mark,
 "   if(method==='DELETE'&&(/^\\/friends\\/\\d+$/.test(path)||/^\\/friend-requests\\/cancel\\/\\d+$/.test(path))){return next();}",
 "   if(method==='DELETE'&&(/^\\/forums\\/\\d+\\/answers\\/\\d+$/.test(path)||/^\\/answers\\/\\d+\\/comments\\/\\d+$/.test(path))){return next();}",
 ].join('\n')+'\n';
 g=g.slice(0,i)+add+g.slice(i);
}
if(!a.includes(mark)){
 // The previous community UI update removed the local userId dependency.
 // If not installed, handle it here without replacing the whole page.
 a=a.replace(/^\s*const userId = localStorage.getItem\('userId'\);\r?\n/m,'').replace(/^\s*const username = localStorage.getItem\('username'\) \|\| 'You';\r?\n/m,'');
 a=a.replaceAll('if (!token || !userId) {','if (!token) {').replaceAll('description: "You must be logged in",','description: "Для публикации необходимо войти в аккаунт",');
 a=a.replace(/^\s*user: username,\r?\n\s*user_id: Number\(userId\),\r?\n/m,'\n');
 a='// '+mark+'\nimport { jwtDecode } from "jwt-decode";\nimport { apiUrl } from "@/lib/settings";\n'+a;
 a=swap(a,"    const token = localStorage.getItem('token');",[
 "    const token = localStorage.getItem('token');",
 '    const [deleteTarget,setDeleteTarget]=useState<{kind:"answer"|"comment";answerId:number;commentId?:number}|null>(null);',
 '    const [deleting,setDeleting]=useState(false);',
 '    let identity:{id?:number;role?:string;scope?:string;exp?:number}={};',
 '    try{if(token)identity=jwtDecode(token);}catch{}',
 '    const canDelete=(owner:number)=>Boolean(token&&identity.id&&(!identity.exp||identity.exp*1000>Date.now())&&((identity.role==="admin"&&identity.scope!=="platform-guest")||Number(owner)===Number(identity.id)));',
 '    const deletePublication=async()=>{',
 '        if(!deleteTarget||deleting||!token)return;',
 '        const target=deleteTarget;setDeleting(true);',
 '        try{',
 '            const path=target.kind==="answer"?"/forums/"+forumId+"/answers/"+target.answerId:"/answers/"+target.answerId+"/comments/"+target.commentId;',
 '            const response=await fetch(apiUrl(path),{method:"DELETE",headers:{Authorization:"Bearer "+token}});',
 '            const data=await response.json().catch(()=>null);',
 '            if(!response.ok)throw Error(data?.message||"Не удалось удалить публикацию.");',
 '            setAnswers(old=>target.kind==="answer"?old.filter(item=>item.id!==target.answerId):old.map(item=>item.id===target.answerId?{...item,comments:(item.comments||[]).filter(comment=>comment.id!==target.commentId)}:item));',
 '            setDeleteTarget(null);toast({title:target.kind==="answer"?"Ответ удалён":"Комментарий удалён"});',
 '        }catch(e){toast({title:"Ошибка",description:e instanceof Error?e.message:"Не удалось удалить публикацию.",variant:"destructive"});}',
 '        finally{setDeleting(false);}',
 '    };'
 ].join('\n'));
 a=swap(a,'{formatDateTime(answer.created_at)}\n                                                    </Badge>','{formatDateTime(answer.created_at)}\n                                                    </Badge>\n                                                    {canDelete(answer.user_id)&&<Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive" title="Удалить ответ" aria-label="Удалить ответ" onClick={()=>setDeleteTarget({kind:"answer",answerId:answer.id})}><Trash2 className="h-4 w-4"/></Button>}');
 a=swap(a,'{formatDateTime(comment.created_at)}\n                                                                        </span>','{formatDateTime(comment.created_at)}\n                                                                        </span>\n                                                                        {canDelete(comment.user_id)&&<Button type="button" size="icon" variant="ghost" className="ml-auto h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive" title="Удалить комментарий" aria-label="Удалить комментарий" onClick={()=>setDeleteTarget({kind:"comment",answerId:answer.id,commentId:comment.id})}><Trash2 className="h-3.5 w-3.5"/></Button>}');
 const anchor='<Dialog open={showAddAnswerModal}';
 const i=a.indexOf(anchor);if(i<0)throw Error('Answer dialog missing');
 a=a.slice(0,i)+ '<Dialog open={!!deleteTarget} onOpenChange={open=>{if(!open&&!deleting)setDeleteTarget(null);}}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>{deleteTarget?.kind==="answer"?"Удалить ответ?":"Удалить комментарий?"}</DialogTitle></DialogHeader><p className="text-sm text-muted-foreground">{deleteTarget?.kind==="answer"?"Ответ и все комментарии к нему будут удалены без возможности восстановления.":"Комментарий будет удалён. Ответ и остальные комментарии сохранятся."}</p><div className="flex justify-end gap-2"><Button variant="outline" disabled={deleting} onClick={()=>setDeleteTarget(null)}>Отмена</Button><Button variant="destructive" disabled={deleting} onClick={()=>void deletePublication()}>{deleting?"Удаление…":"Удалить"}</Button></div></DialogContent></Dialog>\n                '+a.slice(i);
}
for(const [f,s] of [[backend,b],[guest,g],[answers,a]])fs.writeFileSync(f,s);
console.log(mark+' applied');

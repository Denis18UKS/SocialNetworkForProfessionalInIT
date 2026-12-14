import fs from 'node:fs';
const backend=process.argv[2]||'backend/server.production.js';
const ownerPage='src/pages/MyProfile.tsx',visitorPage='src/pages/UsersProfiles.tsx';
let b=fs.readFileSync(backend,'utf8'),owner=fs.readFileSync(ownerPage,'utf8'),visitor=fs.readFileSync(visitorPage,'utf8');
const replace=(s,a,v)=>{if(s.split(a).length!==2)throw Error('Missing or ambiguous integration point: '+a.slice(0,100));return s.replace(a,v);};
const section=(s,start,end,fn)=>{const a=s.indexOf(start),z=s.indexOf(end,a+start.length);if(a<0||z<0)throw Error('Missing section: '+start);return s.slice(0,a)+fn(s.slice(a,z))+s.slice(z);};
if(!b.includes('GITUS_REPO_VISIBILITY_V1')){
 b=replace(b,"app.use('/github', githubRoutes);","// GitHub routes are registered with the repository visibility guard below.");
 b=replace(b,'const normalizeRepo = (repo, provider) => ({','// GITUS_REPO_VISIBILITY_V1\nconst {createRepositoryVisibility,isPublicRepo}=require("./repository-visibility.cjs");\nconst repositoryVisibility=createRepositoryVisibility(db);\nconst normalizeRepo = (repo, provider) => ({');
 b=replace(b,'data.map((repo) => normalizeRepo(repo, provider))','data.filter(repo=>isPublicRepo(repo,provider)).map((repo) => normalizeRepo(repo, provider))');
 b=replace(b,'simple=true&order_by=updated_at','simple=true&visibility=public&order_by=updated_at');
 b=replace(b,'SELECT repo_name AS name, repo_url AS html_url, provider, language, stargazers_count, forks_count','SELECT repo_name AS name, repo_url AS html_url, provider, language, stargazers_count, forks_count, repo_external_id AS externalId');
 b=section(b,'const getRepositoriesForUser = async','const getUserForGithubUsername =',s=>{
  s=replace(s,'const shouldRefresh = forceRefresh || cached.length === 0;','const verified=await repositoryVisibility.verified(userId,provider,username);\n    if(!verified)cached=[];\n    const shouldRefresh = forceRefresh || !verified || cached.length === 0 || cached.some(r=>!r.externalId);');
  s=replace(s,'await saveRepositories(userId, provider, fresh);','await saveRepositories(userId, provider, fresh);\n        await repositoryVisibility.markVerified(userId,provider,username);');
  return s;
 });
 b=replace(b,'// Получение локальной копии репозиториев пользователя','repositoryVisibility.install({app,auth:verifyToken,getUserForGithubUsername,getRepositoriesForUser,axios,githubHeaders,githubRoutes});\n// Получение локальной копии репозиториев пользователя');
 b=section(b,'app.get("/profile/repositories",','app.get(\'/github/repos/:username/:repoName/branches\'',s=>{
  s=replace(s,"const provider = req.query.provider || 'github';","const provider = req.query.provider || 'github';\n    res.set('Cache-Control','private, no-store');\n    if(!['github','gitlab'].includes(provider))return res.status(400).json({message:'Неизвестный провайдер.'});");
  return replace(s,'res.json({ repositories: repos });','res.json({ repositories: await repositoryVisibility.decorate(userId,provider,repos,userId) });');
 });
 for(const [start,end] of [["app.get('/profile',","app.put('/profile/update',"],["app.get('/users/:username',","// Получение репозиториев пользователя (заполняются и обновляются автоматически)"]]){
  b=section(b,start,end,s=>{
   const anchor='res.status(200).json({\n            user: profile,\n            repositories: githubRepositories,\n            githubRepositories,\n            gitlabRepositories,\n        });';
   return replace(s,anchor,"res.set('Cache-Control','private, no-store');\n        const visibleGithub=await repositoryVisibility.decorate(profile.id,'github',githubRepositories,req.user.id);\n        const visibleGitlab=await repositoryVisibility.decorate(profile.id,'gitlab',gitlabRepositories,req.user.id);\n        res.status(200).json({\n            user: profile,\n            repositories: visibleGithub,\n            githubRepositories: visibleGithub,\n            gitlabRepositories: visibleGitlab,\n        });");
  });
 }
 b=section(b,"app.get('/repositories/:github_username',",'// Получение всех новостей',s=>replace(s,'res.status(200).json(repositories);',"res.set('Cache-Control','private, no-store');\n        res.status(200).json(await repositoryVisibility.decorate(users[0].id,'github',repositories,req.user.id));"));
}
function protectRequests(s){
 const pattern=/fetch\(\s*(\x60http:\/\/localhost:5000\/github\/repos\/[^\x60]+\x60)\s*\)/g;
 let count=0;s=s.replace(pattern,(_,url)=>{count++;return 'fetch('+url+', {headers:{Authorization:"Bearer "+(localStorage.getItem("token")||"")},cache:"no-store"})';});
 if(count!==4)throw Error('Expected 4 repository requests, found '+count);
 return s.replace(/(const response = await fetch\(\x60http:\/\/localhost:5000\/github\/repos\/[^\x60]+\x60, \{headers:\{Authorization:"Bearer "\+\(localStorage.getItem\("token"\)\|\|""\)\},cache:"no-store"\}\);)/g,'$1\n      if(!response.ok)throw new Error("Репозиторий недоступен");');
}
function removeFallback(s){
 const a=s.indexOf('if (!data.repositories || data.repositories.length === 0) {');
 if(a<0)throw Error('Missing legacy repository fallback');
 let depth=0,z=a;
 for(;z<s.length;z++){if(s[z]==='{')depth++;else if(s[z]==='}'&&--depth===0)break;}
 if(depth!==0)throw Error('Invalid fallback block');
 return s.slice(0,a)+s.slice(z+1);
}
if(!owner.includes('GITUS_REPO_VISIBILITY_V1')){
 owner=protectRequests(removeFallback(owner));
 owner=replace(owner,'interface Repository {','// GITUS_REPO_VISIBILITY_V1\nimport { Eye, EyeOff } from "lucide-react";\ninterface Repository {\n  externalId?: string;\n  hidden?: boolean;');
 owner=replace(owner,'  const [repoRefreshing, setRepoRefreshing] = useState(false);','  const [repoRefreshing, setRepoRefreshing] = useState(false);\n  const [visibilityBusy,setVisibilityBusy]=useState(false);');
 const method=[
 '  const changeRepoVisibility=async(repo:Repository)=>{',
 '    if(!repo.externalId||repoRefreshing||visibilityBusy)return;',
 '    const provider=activeProvider,externalId=String(repo.externalId),hidden=!repo.hidden;',
 '    setVisibilityBusy(true);',
 '    try{',
 '      const response=await fetch("http://localhost:5000/profile/repositories/visibility",{method:"PUT",headers:{Authorization:"Bearer "+(localStorage.getItem("token")||""),"Content-Type":"application/json"},body:JSON.stringify({provider,externalId,hidden})});',
 '      const data=await response.json().catch(()=>({}));',
 '      if(!response.ok)throw Error(data.message||"Не удалось сохранить видимость");',
 '      const update=(items:Repository[])=>items.map(item=>String(item.externalId)===externalId?{...item,hidden:Boolean(data.hidden)}:item);',
 '      if(provider==="github")setGithubRepositories(update);else setGitlabRepositories(update);',
 '      toast({title:hidden?"Репозиторий скрыт в SocialBird":"Репозиторий снова виден в SocialBird",description:"Настройки в GitHub и GitLab не изменены."});',
 '    }catch(error){toast({title:"Ошибка",description:error instanceof Error?error.message:"Не удалось сохранить видимость",variant:"destructive"});}',
 '    finally{setVisibilityBusy(false);}',
 '  };',
 '  const handleDownload = async (repoName: string) => {'].join('\n');
 owner=replace(owner,'  const handleDownload = async (repoName: string) => {',method);
 owner=replace(owner,'disabled={repoRefreshing}','disabled={repoRefreshing||visibilityBusy}');
 owner=replace(owner,'    setRepoPage(1);\n  }, [activeProvider, githubRepositories, gitlabRepositories]);','    setRepoPage(page=>Math.min(page,Math.max(1,Math.ceil(source.filter(repo=>repo.name.toLowerCase().includes(searchTerm.toLowerCase())).length/10))));\n  }, [activeProvider, githubRepositories, gitlabRepositories]);\n  useEffect(()=>setRepoPage(1),[activeProvider]);');
 owner=replace(owner,'key={\x60$'+'{activeProvider}-$'+'{repo.name}-$'+'{repoCacheVersion}\x60}','key={\x60$'+'{activeProvider}-$'+'{repo.externalId||repo.html_url}-$'+'{repoCacheVersion}\x60}');
 owner=replace(owner,'                      downloadLoading={downloadLoading}','                      downloadLoading={downloadLoading}\n                      onVisibility={()=>void changeRepoVisibility(repo)}\n                      visibilityBusy={visibilityBusy||repoRefreshing}');
 owner=replace(owner,'const RepositoryItem = ({ repo, user, provider, onDownload, downloadLoading }: {','const RepositoryItem = ({ repo, user, provider, onDownload, downloadLoading,onVisibility,visibilityBusy }: {');
 owner=replace(owner,'  downloadLoading: boolean\n})','  downloadLoading: boolean,\n  onVisibility:()=>void,\n  visibilityBusy:boolean\n})');
 owner=replace(owner,'          <div className="flex items-center mt-1 space-x-4 text-sm text-gray-600 dark:text-gray-400">','          <span className={"mt-1 inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs "+(repo.hidden?"bg-muted text-muted-foreground":"bg-primary/10 text-primary")}>{repo.hidden?<EyeOff size={13}/>:<Eye size={13}/>} {repo.hidden?"Скрыт в SocialBird":"Публичный в SocialBird"}</span>\n          <div className="flex items-center mt-1 space-x-4 text-sm text-gray-600 dark:text-gray-400">');
 owner=replace(owner,'        <div className="flex flex-wrap gap-2">\n          {provider === "github" && (','        <div className="flex flex-wrap gap-2">\n          <Button type="button" size="sm" variant="outline" className="gap-2" disabled={visibilityBusy||!repo.externalId} title={!repo.externalId?"Обновите список репозиториев":"Меняет видимость только в SocialBird"} onClick={onVisibility}>{repo.hidden?<Eye size={16}/>:<EyeOff size={16}/>} {repo.hidden?"Показать":"Скрыть"}</Button>\n          {provider === "github" && (');
}
if(!visitor.includes('GITUS_REPO_VISIBILITY_V1'))visitor='// GITUS_REPO_VISIBILITY_V1\n'+protectRequests(removeFallback(visitor));
fs.writeFileSync(backend,b);fs.writeFileSync(ownerPage,owner);fs.writeFileSync(visitorPage,visitor);
console.log('Repository visibility integrated; Git providers unchanged');

import fs from 'node:fs';
const marker='GITUS_REPOSITORY_LIST_UI_V2';
const paths=['src/pages/MyProfile.tsx','src/pages/UsersProfiles.tsx'];
const swap=(s,pattern,value,label)=>{const count=typeof pattern==='string'?s.split(pattern).length-1:[...s.matchAll(new RegExp(pattern.source,pattern.flags.includes('g')?pattern.flags:pattern.flags+'g'))].length;if(count!==1)throw Error(label+': expected one match, got '+count);return s.replace(pattern,()=>value);};
const between=(s,start,end,fn)=>{const a=s.indexOf(start),z=s.indexOf(end,a+start.length);if(a<0||z<0)throw Error('Missing section '+start);return s.slice(0,a)+fn(s.slice(a,z))+s.slice(z);};
function patch(s,owner){
 if(s.includes(marker))return s;
 if(!s.includes('GITUS_REPO_VISIBILITY_V1'))throw Error('Install repository visibility update first');
 const ind=owner?'  ':'    ';
 const imports='// '+marker+'\nimport { RepositoryCardHeader, RepositoryToolbar, RepositoryEmpty, RepositoryPagination, filterRepositories, clampRepositoryPage, repositoryPageSize, type RepositoryVisibilityFilter } from "@/components/RepositoryListUI";\nimport { GitCommit, FolderOpen } from "lucide-react";\n';
 s=imports+s;
 // These types are present after the guest update; harmless optional fields on earlier versions.
 if(!s.includes('guestPreview?: boolean;'))s=swap(s,'interface Repository {','interface Repository {\n  guestPreview?: boolean;','repo interface');
 if(!owner&&!s.includes('externalId?: string;'))s=swap(s,'interface Repository {','interface Repository {\n  externalId?: string;','public repo id');
 if(owner&&!/guest\?: boolean;/.test(s))s=swap(s,'interface User {','interface User {\n  guest?: boolean;','guest flag');
 s=s.replace(/^\s*const \[repositories, setRepositories\] = useState<Repository\[\]>\(\[\]\);\r?\n/m,'');
 s=s.replace(/^\s*const \[filteredRepositories, setFilteredRepositories\] = useState<Repository\[\]>\(\[\]\);\r?\n/m,'');
 s=s.replace(/^\s*setRepositories\(github\);\r?\n/m,'').replace(/^\s*setFilteredRepositories\(github\);\r?\n/m,'');
 const end=owner?'const refreshRepositories = async () => {':'const handleDownload = async (repoName: string) => {';
 s=between(s,'const handleSearch = ',end,()=>{
   const lines=[
    ...(owner?['const [visibilityFilter,setVisibilityFilter]=useState<RepositoryVisibilityFilter>("all");']:[]),
    'const repositories=activeProvider==="github"?githubRepositories:gitlabRepositories;',
    ...(owner?['const hiddenCount=repositories.filter(repo=>repo.hidden===true).length;']:[]),
    'const filteredRepositories=filterRepositories(repositories,searchTerm'+(owner?',user?.guest?"all":visibilityFilter':'')+');',
    'const currentRepoPage=clampRepositoryPage(repoPage,filteredRepositories.length);',
    'useEffect(()=>{if(repoPage!==currentRepoPage)setRepoPage(currentRepoPage);},[repoPage,currentRepoPage]);',
    'const handleSearch=(value:string)=>{setSearchTerm(value);setRepoPage(1);};',
    'const handleProvider=(value:"github"|"gitlab")=>{setActiveProvider(value);setRepoPage(1);};',
    ...(owner?['const handleVisibilityFilter=(value:RepositoryVisibilityFilter)=>{setVisibilityFilter(value);setRepoPage(1);};']:[]),
   ];
   return lines.join('\n'+ind)+'\n\n'+ind;
 });
 if(owner){
   s=between(s,'const refreshRepositories = async () => {','const changeRepoVisibility=',part=>{
     part=part.replace(/^\s*const source = activeProvider === "github" \? github : gitlab;\r?\n/m,'').replace(/^\s*setRepositories\(source\);\r?\n/m,'').replace(/^\s*setFilteredRepositories\([^\n]+\);\r?\n/m,'').replace(/^\s*setRepoPage\(1\);\r?\n/m,'');
     return part;
   });
 }
 if(/setFilteredRepositories\(|setRepositories\(/.test(s))throw Error('Obsolete duplicated list state remains');
 s=between(s,'{/* Repositories Section */}','{/* Scroll to Top Button */}',part=>{
   const begin=part.indexOf('<CardHeader>'),end=part.lastIndexOf('</CardContent>');
   if(begin<0||end<0)throw Error('Missing list card');
   const original=part.slice(begin,end+'</CardContent>'.length);
   const itemStart=original.indexOf('<RepositoryItem'),itemEnd=original.indexOf('/>',itemStart);
   if(itemStart<0||itemEnd<0)throw Error('Missing repository item');
   let item=original.slice(itemStart,itemEnd+2);
   if(!owner)item=item.replace(/key=\{repo.name \+ index\}/,'key={activeProvider+"-"+(repo.externalId||repo.html_url)}');
   const toolbar='<RepositoryToolbar title="'+(owner?'Мои репозитории':'Репозитории')+'" provider={activeProvider} onProvider={handleProvider} gitlabDisabled={!user.gitlab_username && gitlabRepositories.length===0} search={searchTerm} onSearch={handleSearch} total={repositories.length} matched={filteredRepositories.length}'+(owner?' visibility={user.guest?undefined:visibilityFilter} onVisibility={user.guest?undefined:handleVisibilityFilter} hiddenCount={hiddenCount} refreshAction={<Button size="sm" variant="outline" onClick={refreshRepositories} disabled={repoRefreshing||visibilityBusy} className="gap-2"><RefreshCw className={"h-4 w-4 "+(repoRefreshing?"animate-spin":"")}/>Обновить</Button>}':'')+' />';
   const empty=owner?'searchTerm.trim()?"Попробуйте изменить запрос":visibilityFilter==="hidden"?"У вас нет скрытых репозиториев":visibilityFilter==="visible"?"Нет видимых репозиториев":"Подключите GitHub или GitLab"':'searchTerm.trim()?"Попробуйте изменить запрос":"У пользователя пока нет доступных репозиториев"';
   const replacement='<CardHeader className="space-y-0 p-4 sm:p-5">\n'+toolbar+'\n</CardHeader>\n<CardContent className="min-w-0 px-3 pb-4 sm:px-5 sm:pb-5">\n{filteredRepositories.length===0?<RepositoryEmpty message={'+empty+'}/>:<ul className="min-w-0 space-y-2.5">{filteredRepositories.slice((currentRepoPage-1)*repositoryPageSize,currentRepoPage*repositoryPageSize).map(repo=>(\n'+item+'\n))}</ul>}\n<RepositoryPagination page={currentRepoPage} total={filteredRepositories.length} onChange={setRepoPage}/>\n</CardContent>';
   return part.slice(0,begin)+replacement+part.slice(end+'</CardContent>'.length);
 });
 s=between(s,'{/* Repository Header */}','{/* Commits Section */}',part=>{
   const start=part.indexOf('{provider === "github"');
   if(start<0)throw Error('Missing GitHub actions');
   const actionEnd=part.indexOf('</>\n',start);
   // Locate the outer fragment closing via its indentation, not the inner download fragment.
   const close=part.lastIndexOf('</>');
   if(close<start||actionEnd<0)throw Error('Missing GitHub fragment');
   const open=part.indexOf('<>',start);
   let actions=part.slice(open+2,close);
   actions=actions.replace(/variant=\{activeSection === "commits" \? "default" : "outline"\}/,'variant={activeSection === "commits" ? "secondary" : "ghost"} aria-pressed={activeSection==="commits"}')
     .replace(/variant=\{activeSection === "files" \? "default" : "outline"\}/,'variant={activeSection === "files" ? "secondary" : "ghost"} aria-pressed={activeSection==="files"}')
     .replaceAll('className="border-[#6E59A5] text-[#6E59A5] hover:bg-[#6E59A5]/10"','className="h-8 gap-1.5 px-2.5 text-xs"')
     .replace('className="bg-[#6E59A5] hover:bg-[#5a4a8a]"','variant="ghost" className="ml-auto h-8 gap-1.5 px-2.5 text-xs"')
     .replace('{activeSection === "commits" ? "Скрыть коммиты" : "Коммиты"}','<GitCommit className="h-4 w-4"/>{activeSection === "commits" ? "Закрыть коммиты" : "Коммиты"}')
     .replace('{activeSection === "files" ? "Скрыть файлы" : "Файлы"}','<FolderOpen className="h-4 w-4"/>{activeSection === "files" ? "Закрыть файлы" : "Файлы"}')
     .replace('<Download className="h-4 w-4 mr-2" /> Скачать','<Download className="h-4 w-4" /> Скачать');
   const visibility=owner?' visibilityAction={!repo.guestPreview&&<Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 px-2.5 text-xs" disabled={visibilityBusy||!repo.externalId} title={!repo.externalId?"Обновите список репозиториев":repo.hidden?"Показать репозиторий":"Скрыть репозиторий"} onClick={onVisibility}>{repo.hidden?<Eye className="h-4 w-4"/>:<EyeOff className="h-4 w-4"/>}{repo.hidden?"Показать":"Скрыть"}</Button>}':'';
   return '{/* Repository Header */}\n<RepositoryCardHeader repo={repo}'+visibility+'>\n{provider==="github"&&!repo.guestPreview&&<>'+actions+'</>}\n</RepositoryCardHeader>\n\n';
 });
 s=s.replace(/className="space-y-4"(?=\s*>\s*\{\/\* Repository Header)/,'className="min-w-0 space-y-2"');
 // Only remove imports no longer needed, retain all detail view dependencies.
 s=s.replace('ChevronUp, GitFork, Star, Download','ChevronUp, Download');
 s=s.replace(/^import \{ Tabs, TabsList, TabsTrigger \} from "@\/components\/ui\/tabs";\r?\n/m,'');
 if(!/<Input\b/.test(s))s=s.replace(/^import \{ Input \} from "@\/components\/ui\/input";\r?\n/m,'');
 if(s.includes('Публичный в SocialBird')||s.includes('Скрыт в SocialBird</span>'))throw Error('Old visibility badge remains');
 return s;
}
const results=paths.map((path,i)=>[path,patch(fs.readFileSync(path,'utf8'),i===0)]);
for(const [path,s] of results)fs.writeFileSync(path,s);
console.log('GITUS_REPOSITORY_LIST_UI_V2 applied to both profiles');

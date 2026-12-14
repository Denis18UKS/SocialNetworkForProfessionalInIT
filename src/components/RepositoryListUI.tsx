import type { ReactNode } from "react";
import { BookMarked, ExternalLink, GitFork, Star, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type RepositoryVisibilityFilter = "all" | "visible" | "hidden";
export type RepositorySummary = {
  name: string;
  html_url: string;
  language?: string | null;
  stargazers_count?: number;
  forks_count?: number;
  hidden?: boolean;
  guestPreview?: boolean;
};
export function filterRepositories<T extends RepositorySummary>(repos: T[], search: string, visibility: RepositoryVisibilityFilter = "all"): T[] {
  const query = search.trim().toLowerCase();
  return repos.filter(repo => repo.name.toLowerCase().includes(query) &&
    (visibility === "all" || (visibility === "hidden" ? repo.hidden === true : repo.hidden !== true)));
}
export const repositoryPageSize = 10;
export const repositoryPageCount = (length: number) => Math.max(1, Math.ceil(length / repositoryPageSize));
export const clampRepositoryPage = (page: number, length: number) => Math.max(1, Math.min(page, repositoryPageCount(length)));
const languageColors: Record<string,string> = {
  TypeScript:"#3178c6", JavaScript:"#f1e05a", Java:"#b07219", Python:"#3572a5",
  "C#":"#178600", "C++":"#f34b7d", C:"#777777", HTML:"#e34c26", CSS:"#563d7c",
  Kotlin:"#a97bff", Rust:"#dea584", Go:"#00add8", PHP:"#777bb4", Shell:"#89e051",
  Vue:"#41b883", Ruby:"#701516", Dart:"#00b4ab", GLSL:"#5686a5", Swift:"#f05138"
};
export function RepositoryCardHeader({repo, visibilityAction, children}: {repo: RepositorySummary; visibilityAction?: ReactNode; children?: ReactNode}) {
  const hasActions = !!children;
  return <div className="min-w-0 overflow-hidden rounded-xl border border-border/80 bg-card transition-colors hover:border-primary/30">
    <div className="flex min-w-0 items-start gap-3 px-3 py-3 sm:px-4">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40 text-muted-foreground"><BookMarked className="h-[18px] w-[18px]" aria-hidden="true"/></div>
      <div className="min-w-0 flex-1">
        <a href={repo.html_url} target="_blank" rel="noopener noreferrer" title={repo.name} className="group inline-flex max-w-full items-start gap-1.5 break-all text-sm font-semibold leading-5 text-foreground hover:text-primary hover:underline sm:text-base">
          <span className="min-w-0 break-all">{repo.name}</span><ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true"/>
        </a>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {repo.language && <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{backgroundColor:languageColors[repo.language] || "#94a3b8"}} aria-hidden="true"/>{repo.language}</span>}
          {repo.stargazers_count !== undefined && <span className="inline-flex items-center gap-1" title="Звёзды"><Star className="h-3.5 w-3.5" aria-hidden="true"/>{repo.stargazers_count}</span>}
          {repo.forks_count !== undefined && <span className="inline-flex items-center gap-1" title="Форки"><GitFork className="h-3.5 w-3.5" aria-hidden="true"/>{repo.forks_count}</span>}
        </div>
      </div>
      {visibilityAction && <div className="shrink-0">{visibilityAction}</div>}
    </div>
    {hasActions && <div className="flex flex-wrap items-center gap-1 border-t border-border/60 px-2 py-1.5 sm:px-3">{children}</div>}
  </div>;
}
export function RepositoryToolbar({title,provider,onProvider,gitlabDisabled,search,onSearch,total,matched,visibility,onVisibility,hiddenCount=0,refreshAction}:{
  title:string;provider:"github"|"gitlab";onProvider:(value:"github"|"gitlab")=>void;gitlabDisabled:boolean;
  search:string;onSearch:(value:string)=>void;total:number;matched:number;
  visibility?:RepositoryVisibilityFilter;onVisibility?:(value:RepositoryVisibilityFilter)=>void;hiddenCount?:number;refreshAction?:ReactNode;
}){
 const options: {value:RepositoryVisibilityFilter;label:string;count:number}[] = [
  {value:"all",label:"Все",count:total},{value:"visible",label:"Видимые",count:total-hiddenCount},{value:"hidden",label:"Скрытые",count:hiddenCount}
 ];
 return <div className="space-y-3">
   <div className="flex flex-wrap items-center justify-between gap-2">
     <div><h2 className="text-xl font-semibold tracking-tight text-foreground">{title}</h2><p className="mt-0.5 text-xs text-muted-foreground">Найдено: {matched} из {total}</p></div>
     {refreshAction}
   </div>
   <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
     <Tabs value={provider} onValueChange={value=>onProvider(value as "github"|"gitlab")} className="shrink-0">
       <TabsList className="w-full sm:w-auto"><TabsTrigger className="flex-1 sm:flex-none" value="github">GitHub</TabsTrigger><TabsTrigger className="flex-1 sm:flex-none" value="gitlab" disabled={gitlabDisabled}>GitLab</TabsTrigger></TabsList>
     </Tabs>
     <div className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"/><Input className="w-full pl-9" type="search" aria-label="Поиск репозиториев" placeholder="Поиск репозиториев..." value={search} onChange={event=>onSearch(event.target.value)}/></div>
   </div>
   {visibility!==undefined && onVisibility && <div role="group" aria-label="Фильтр видимости" className="flex flex-wrap items-center gap-1.5">{options.map(option=><Button key={option.value} type="button" size="sm" variant={visibility===option.value?"secondary":"ghost"} aria-pressed={visibility===option.value} onClick={()=>onVisibility(option.value)} className="h-8 gap-1.5 px-2.5 text-xs">{option.label}<span className="tabular-nums text-muted-foreground">{option.count}</span></Button>)}</div>}
 </div>;
}
export function RepositoryEmpty({message}:{message:string}){
 return <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-4 py-8 text-center"><BookMarked className="h-7 w-7 text-muted-foreground"/><h3 className="text-sm font-semibold text-foreground">Репозитории не найдены</h3><p className="text-xs text-muted-foreground">{message}</p></div>;
}
export function RepositoryPagination({page,total,onChange}:{page:number;total:number;onChange:(page:number)=>void}){
 const count=repositoryPageCount(total);
 if(count<=1)return null;
 return <nav aria-label="Страницы репозиториев" className="mt-4 flex flex-wrap items-center justify-between gap-2">
  <span className="text-xs text-muted-foreground tabular-nums">{(page-1)*repositoryPageSize+1}–{Math.min(page*repositoryPageSize,total)} из {total}</span>
  <div className="flex items-center gap-2"><Button variant="outline" size="sm" disabled={page<=1} onClick={()=>onChange(page-1)}>Назад</Button><span className="text-xs tabular-nums text-muted-foreground">{page} / {count}</span><Button variant="outline" size="sm" disabled={page>=count} onClick={()=>onChange(page+1)}>Вперёд</Button></div>
 </nav>;
}

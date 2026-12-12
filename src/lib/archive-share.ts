const routePattern=/^\/c-party\/shared\/(archive\/[0-9]+|(?:folder|video)\/[a-f0-9-]{36})$/i;
const keyPattern=/^[a-f0-9]{64}$/i;
const storageKey="socialbird:archive-share-return:v1";
export function archiveShareTime(search:string,hash=""):number|undefined{
 const raw=new URLSearchParams(search).get("t")??new URLSearchParams(hash.replace(/^#/,"")).get("t");
 if(raw===null||!/^\d{1,9}$/.test(raw))return undefined;
 return Number(raw);
}
export function formatArchiveTime(seconds:number){
 const n=Math.max(0,Math.floor(Number.isFinite(seconds)?seconds:0));
 const h=Math.floor(n/3600),m=Math.floor(n/60)%60,s=n%60;
 return (h?String(h)+":":"")+String(m).padStart(2,"0")+":"+String(s).padStart(2,"0");
}
export function parseArchiveTime(raw:string):number|undefined{
 const text=raw.trim();if(!/^\d{1,9}(?::\d{1,2}){0,2}$/.test(text))return undefined;
 const parts=text.split(":").map(Number);
 if(parts.slice(1).some(n=>n>59))return undefined;
 const n=parts.reduce((sum,n)=>sum*60+n,0);
 return Number.isSafeInteger(n)&&n<=999999999?n:undefined;
}
export function archiveSharePath(kind:string,id:string|number,key?:string,time?:number){
 const path="/c-party/shared/"+encodeURIComponent(kind)+"/"+encodeURIComponent(String(id));
 if(!routePattern.test(path))throw Error("Некорректная ссылка");
 const t=kind==="video"&&typeof time==="number"&&Number.isFinite(time)&&time>=0&&time<=999999999?"?t="+Math.floor(time):"";
 return path+t+(key&&keyPattern.test(key)?"#key="+encodeURIComponent(key):"");
}
export function archiveShareKey(hash:string,search:string){
 const key=new URLSearchParams(hash.replace(/^#/,"")).get("key")??new URLSearchParams(search).get("key")??"";
 return keyPattern.test(key)?key:"";
}
function validateReturn(path:string){
 const url=new URL(path,window.location.origin);
 if(url.origin!==window.location.origin||!routePattern.test(url.pathname))return null;
 const [, , ,kind,id]=url.pathname.split("/");
 return archiveSharePath(kind,id,archiveShareKey(url.hash,url.search),archiveShareTime(url.search,url.hash));
}
export function rememberArchiveShare(path:string){
 try{
  const valid=validateReturn(path);if(!valid)return;
  sessionStorage.setItem(storageKey,JSON.stringify({path:valid,expires:Date.now()+86400000}));
 }catch{}
}
export function takeArchiveShareReturn():string|null{
 try{
  const raw=sessionStorage.getItem(storageKey);
  sessionStorage.removeItem(storageKey);
  if(!raw)return null;
  const saved=JSON.parse(raw);
  if(typeof saved.path!=="string"||!Number.isFinite(saved.expires)||saved.expires<Date.now())return null;
  return validateReturn(saved.path);
 }catch{return null;}
}

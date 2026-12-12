const routePattern=/^\/c-party\/shared\/(archive\/[0-9]+|(?:folder|video)\/[a-f0-9-]{36})$/i;
const keyPattern=/^[a-f0-9]{64}$/i;
const storageKey="socialbird:archive-share-return:v1";
export function archiveSharePath(kind:string,id:string|number,key?:string){
 const path="/c-party/shared/"+encodeURIComponent(kind)+"/"+encodeURIComponent(String(id));
 if(!routePattern.test(path))throw Error("Некорректная ссылка");
 return path+(key&&keyPattern.test(key)?"#key="+encodeURIComponent(key):"");
}
export function archiveShareKey(hash:string,search:string){
 const key=new URLSearchParams(hash.replace(/^#/,"")).get("key")??new URLSearchParams(search).get("key")??"";
 return keyPattern.test(key)?key:"";
}
export function rememberArchiveShare(path:string){
 try{
  const url=new URL(path,window.location.origin);
  if(url.origin!==window.location.origin||!routePattern.test(url.pathname))return;
  const key=archiveShareKey(url.hash,url.search);
  sessionStorage.setItem(storageKey,JSON.stringify({path:url.pathname+(key?"#key="+key:""),expires:Date.now()+86400000}));
 }catch{}
}
export function takeArchiveShareReturn():string|null{
 try{
  const raw=sessionStorage.getItem(storageKey);
  sessionStorage.removeItem(storageKey);
  if(!raw)return null;
  const saved=JSON.parse(raw);
  if(typeof saved.path!=="string"||!Number.isFinite(saved.expires)||saved.expires<Date.now())return null;
  const url=new URL(saved.path,window.location.origin);
  if(url.origin!==window.location.origin||!routePattern.test(url.pathname))return null;
  const key=archiveShareKey(url.hash,url.search);
  return url.pathname+(key?"#key="+key:"");
 }catch{return null;}
}

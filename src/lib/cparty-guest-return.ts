const key="socialbird:cparty-return:v1";
export function rememberCPartyReturn(roomId:string,invite:string){
 if(!/^\d{1,15}$/.test(roomId)||!/^([a-f0-9]{64})?$/.test(invite))return;
 try{sessionStorage.removeItem("socialbird:archive-share-return:v1");sessionStorage.setItem(key,JSON.stringify({roomId,invite,expires:Date.now()+86400000}));}catch{}
}
export function takeCPartyReturn(){
 try{const raw=sessionStorage.getItem(key);sessionStorage.removeItem(key);if(sessionStorage.getItem("socialbird:archive-share-return:v1")||!raw)return null;const p=JSON.parse(raw);if(typeof p.roomId!=="string"||!/^\d{1,15}$/.test(p.roomId)||typeof p.invite!=="string"||!/^([a-f0-9]{64})?$/.test(p.invite)||!Number.isFinite(p.expires)||p.expires<Date.now())return null;return "/c-party/room/"+p.roomId+(p.invite?"?invite="+encodeURIComponent(p.invite):"");}catch{return null;}
}

type Request={message:string;defaultValue?:string;kind:"confirm"|"prompt"|"alert";resolve:(value:any)=>void};
export const ask=(kind:Request["kind"],message:string,defaultValue?:string):Promise<any>=>new Promise(resolve=>window.dispatchEvent(new CustomEvent("sb-dialog",{detail:{kind,message,defaultValue,resolve}})));
export const confirmDialog=(message:string):Promise<boolean>=>ask("confirm",message);
export const promptDialog=(message:string,defaultValue=""):Promise<string|null>=>ask("prompt",message,defaultValue);
export const alertDialog=(message:string):Promise<void>=>ask("alert",message);

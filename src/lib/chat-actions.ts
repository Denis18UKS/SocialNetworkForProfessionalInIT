import { apiUrl } from "@/lib/settings";
export type Scope="personal"|"group";
export type Reaction={key:string;name?:string|null;count:number;mine:boolean;users:string[]};
export type CustomReaction={id:number;owner_id:number;name:string;pack_name:string;visibility:string;group_id?:number|null};
export type Destination={id:number;name:string;scope:Scope};
export async function chatAction<T>(path:string,method="GET",body?:unknown):Promise<T>{
 const token=localStorage.getItem("token");
 const response=await fetch(apiUrl("/chat-actions/"+path),{method,headers:{Authorization:"Bearer "+token,...(body===undefined?{}:{"Content-Type":"application/json"})},body:body===undefined?undefined:JSON.stringify(body)});
 const data=await response.json().catch(()=>null);
 if(!response.ok)throw Error(data?.message||"Не удалось выполнить действие");
 return data as T;
}
export const reactionImageUrl=(key:string)=>apiUrl("/chat-actions/reaction-image/"+key.slice(2));

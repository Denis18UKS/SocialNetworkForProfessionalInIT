// Build only the tree a visitor can traverse with the supplied share key.
// Explicitly public descendants of a hidden folder are not disclosed via that tree.
function sharedArchiveTree({rootId=null,account,folders,videos,key}){
 const byId=new Map(folders.map(f=>[String(f.id),f]));
 const memo=new Map();
 function effective(item){
  if(item.visibility!=='inherit')return item;
  let p=item.folder_id??item.parent_id;
  const seen=new Set();
  while(p!=null&&p!==''){
   p=String(p);
   if(seen.has(p))return null;
   seen.add(p);
   const f=byId.get(p);if(!f)return null;
   if(f.visibility!=='inherit')return f;
   p=f.parent_id;
  }
  return account;
 }
 function readable(item){
  const c=effective(item);
  return !!c&&(c.visibility==='public'||(c.visibility==='link'&&typeof key==='string'&&/^[a-f0-9]{64}$/i.test(key)&&key===c.share_token));
 }
 const root=rootId==null?null:String(rootId);
 const children=new Map();
 for(const f of folders){const p=f.parent_id==null?null:String(f.parent_id);if(!children.has(p))children.set(p,[]);children.get(p).push(f);}
 const allowed=new Set([root]),queue=[root],out=[];
 for(let i=0;i<queue.length;i++)for(const f of children.get(queue[i])||[]){
  const id=String(f.id);if(allowed.has(id)||!readable(f))continue;
  allowed.add(id);queue.push(id);out.push({id:f.id,name:f.name,parent_id:f.parent_id});
 }
 return {folders:out, videos:videos.filter(v=>allowed.has(v.folder_id==null?null:String(v.folder_id))&&readable(v))};
}
module.exports={sharedArchiveTree};

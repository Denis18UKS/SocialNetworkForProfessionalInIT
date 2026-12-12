import fs from 'node:fs';
const files=['src/pages/Chats.tsx','src/pages/GroupChats.tsx'];
let changed=0;
for(const file of files){
 let s=fs.readFileSync(file,'utf8');
 if(s.includes('GITUS_CUSTOM_SENDER_SELECT')) continue;
 const pattern=/<select\b([^>]*?)>([\s\S]*?)<\/select>/g;
 let count=0;
 s=s.replace(pattern,(all,attrs,body)=>{
  if(!/Все участники|all participants/i.test(body)) return all;
  count++;
  return '<Git usSelect'.replace('Git us','Gitus')+attrs+'>'+body+'</GitusSelect>';
 });
 if(!count) continue;
 s='// GITUS_CUSTOM_SENDER_SELECT\nimport GitusSelect from "@/components/GitusSelect";\n'+s;
 fs.writeFileSync(file,s);changed+=count;
}
if(!changed && !files.some(f=>fs.readFileSync(f,'utf8').includes('GITUS_CUSTOM_SENDER_SELECT'))) throw Error('Sender filter not found in deployed chat sources; no files changed');
console.log('Custom sender filters updated:',changed);

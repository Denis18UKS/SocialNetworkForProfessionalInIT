import fs from 'node:fs';
import path from 'node:path';
import {emojiCode,splitEmoji} from '../src/lib/chat-emoji.mjs';
const [root,ruFile,enFile,output]=process.argv.slice(2);
const en=JSON.parse(fs.readFileSync(enFile,'utf8')),ru=JSON.parse(fs.readFileSync(ruFile,'utf8'));
const english=new Map(en.map(e=>[e.hexcode,e]));
const rows=[],seen=new Set();
for(const e of ru){
 for(const variant of [e,...(e.skins||[])]){
  const key=variant.emoji;if(!key||seen.has(key))continue;
  const parts=splitEmoji(key);if(parts.length!==1||parts[0].type!=='emoji')continue;
  if(!fs.existsSync(path.join(root,emojiCode(key)+'.svg')))continue;
  seen.add(key);
  rows.push({key,name:variant.label||e.label,search:[e.label,variant.label,...(e.tags||[]),english.get(e.hexcode)?.label,...(english.get(e.hexcode)?.tags||[])].filter(Boolean).join(' ').toLowerCase()});
 }
}
if(rows.length<1000)throw Error('Incomplete reaction catalog: '+rows.length);
fs.writeFileSync(output,JSON.stringify(rows));
console.log('Searchable local reactions:',rows.length);

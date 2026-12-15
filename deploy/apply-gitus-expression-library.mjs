import fs from 'node:fs';
function patchStickerCatalog(s){
 if(s.includes("GITUS_FLUENT_STICKERS_V1"))return s;
 const anchor="            })().catch((error) => {";
 if(!s.includes(anchor))throw Error("Sticker seed anchor missing");
 return s.replace(anchor,`                // GITUS_FLUENT_STICKERS_V1 — separate pack, existing sticker IDs preserved.
                await db.query("INSERT INTO sticker_packs (slug,name,icon_url,sort_order,is_active) VALUES ('fluent-3d','Fluent 3D','/emoji/twemoji/stickers/bird.png',20,1) ON DUPLICATE KEY UPDATE name=VALUES(name),icon_url=VALUES(icon_url),is_active=1");
                const [[fluent]]=await db.query("SELECT id FROM sticker_packs WHERE slug='fluent-3d'");
                for(const [index,key] of ["bird","penguin","cat","dog","fox","owl","panda","koala","rabbit","heart","rocket","party","happy","laugh","cry","love","think","coffee","bug","sleep","wow","fire","cool","hug","laptop","wave","thumb","skull"].entries()){
                    await db.query("INSERT INTO stickers (pack_id,sticker_key,image_url,sort_order,is_active) VALUES (?,?,?,?,1) ON DUPLICATE KEY UPDATE image_url=VALUES(image_url),sort_order=VALUES(sort_order),is_active=1",[fluent.id,key,"/emoji/twemoji/stickers/"+key+".png",index*10]);
                }
`+anchor);
}
function patchStickerUrls(s){
 if(s.includes("GITUS_FLUENT_STICKER_URLS"))return s;
 const anchor='  if (builtIn) return `${import.meta.env.BASE_URL}stickers/socialbird/${builtIn[1]}`;';
 if(!s.includes(anchor))throw Error("Sticker URL anchor");
 return s.replace(anchor,`  // GITUS_FLUENT_STICKER_URLS
  const localFluent = path.match(/^\\/?emoji\\/twemoji\\/stickers\\/([a-z]+\\.png)$/);
  if(localFluent) return import.meta.env.BASE_URL+"emoji/twemoji/stickers/"+localFluent[1];
  if(builtIn){
    const legacy:Record<string,string>={"bird-code.svg":"laptop","bird-hello.svg":"wave","bird-coffee.svg":"coffee","bird-bug.svg":"bug","bird-rocket.svg":"rocket","bird-love.svg":"love","bird-sleep.svg":"sleep","bird-wow.svg":"wow"};
    return import.meta.env.BASE_URL+"emoji/twemoji/stickers/"+legacy[builtIn[1].toLowerCase()]+".png";
  }`);
}
function patchZero(s){
 // Also repair installations that already have the older V1 marker.
 s=s.replace(/\{\s*\(!msg\.sticker_id\s*\|\|\s*msg\.is_deleted\)\s*&&/g,"{Boolean(!msg.sticker_id || msg.is_deleted) &&");
 if(s.includes("GITUS_NO_NUMERIC_JSX_V1"))return s;
 s=s.replaceAll("{(msg.media || msg.file_path) &&","{Boolean(msg.media || msg.file_path) &&").replaceAll("{msg.forward_author &&","{Boolean(msg.forward_author) &&").replaceAll("&& msg.message && (!isVoiceMessage(msg) || revealedVoiceTextIds[msg.id]) &&","&& Boolean(msg.message) && Boolean(!isVoiceMessage(msg) || revealedVoiceTextIds[msg.id]) &&").replaceAll("{msg.duration &&","{Number(msg.duration)>0 &&").replaceAll("{fileSize &&","{Boolean(fileSize) &&").replaceAll("{!expression && messageTranscriptions[msg.id] &&","{!expression && Boolean(messageTranscriptions[msg.id]) &&").replaceAll("{!expression && translatedMessages[msg.id] &&","{!expression && Boolean(translatedMessages[msg.id]) &&");
 return "// GITUS_NO_NUMERIC_JSX_V1\n"+s;
}
for(const [p,fn] of [['backend/stickers.js',patchStickerCatalog],['src/lib/stickers.ts',patchStickerUrls],['src/pages/Chats.tsx',patchZero],['src/pages/GroupChats.tsx',patchZero]])fs.writeFileSync(p,fn(fs.readFileSync(p,'utf8')));

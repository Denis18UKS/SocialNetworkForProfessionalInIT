import fs from 'node:fs';
const app='src/App.tsx',sticker='src/components/StickerBubble.tsx';
let s=fs.readFileSync(app,'utf8');
if(!s.includes('<SocialDialogHost />')){
 if(!s.includes('<MediaViewerHost />'))throw Error('Missing media host');
 s='import SocialDialogHost from "@/components/SocialDialogHost";\n'+s.replace('<MediaViewerHost />','<MediaViewerHost />\n        <SocialDialogHost />');
 fs.writeFileSync(app,s);
}
s=fs.readFileSync(sticker,'utf8');
if(!s.includes('drop-shadow-[0_1px_2px_rgba(0,0,0,0.5)]'))fs.writeFileSync(sticker,s.replace('select-none object-contain','select-none object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.5)] dark:drop-shadow-[0_0_1px_rgba(255,255,255,0.65)]').replace('rounded-xl bg-muted p-3','p-3').replace('animate-pulse rounded-2xl bg-muted/60','animate-pulse'));

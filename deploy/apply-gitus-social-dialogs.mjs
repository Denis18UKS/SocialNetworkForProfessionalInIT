import fs from 'node:fs';
function patchDialog(s){
if(s.includes('GITUS_SOCIAL_DIALOGS_V1')||!/window\.(alert|confirm|prompt)\(/.test(s))return s;
s=s.replaceAll('onClick={()=>{const n=window.prompt','onClick={async()=>{const n=window.prompt').replaceAll('onClick={()=>{if(window.confirm','onClick={async()=>{if(window.confirm');
s=s.replace('window.prompt("Название новой папки чатов:")?.trim()','(await promptDialog("Название новой папки чатов:"))?.trim()');
s=s.replaceAll("window.confirm(","await confirmDialog(").replaceAll("window.prompt(","await promptDialog(").replaceAll("window.alert(","await alertDialog(");
return 'import {confirmDialog,promptDialog,alertDialog} from "@/lib/dialogs";\n// GITUS_SOCIAL_DIALOGS_V1\n'+s;
}
for(const p of ["src/components/GroupOwnerTools.tsx","src/components/StrictUserProfileRoute.tsx","src/components/VideoArchive.tsx","src/components/ChatFolderTabs.tsx","src/components/CPartyLinkControls.tsx","src/components/CPartyGuestSettings.tsx","src/pages/CinemaPartyRoom.tsx","src/pages/CinemaParty.tsx","src/pages/PlatformGuest.tsx","src/pages/ChatFolders.tsx","src/pages/Blacklist.tsx","src/pages/Forum.tsx"])if(fs.existsSync(p))fs.writeFileSync(p,patchDialog(fs.readFileSync(p,'utf8')));

import fs from 'node:fs';
function patchServer(s){if(s.includes("GITUS_CHAT_ACTIONS_V1"))return s;const anchor="registerStickers({";if(!s.includes(anchor))throw Error("missing sticker registration");return s.replace(anchor,"// GITUS_CHAT_ACTIONS_V1\nrequire('./chat-actions.cjs').registerChatActions({app,db,verifyToken,notifyClients,getChatParticipants,hasUserBlockBetween});\n"+anchor);}
function patchPage(s,group){
if(s.includes("GITUS_RECEIPTS_V1"))return s;
s='import { confirmDialog,promptDialog } from "@/lib/dialogs";\nimport { useChatReceipts,ReceiptMark } from "@/components/ChatReceipts";\n// GITUS_RECEIPTS_V1\n'+s;
s=s.replaceAll("window.confirm(","await confirmDialog(").replaceAll("window.prompt(","await promptDialog(");
const ref="const messageRefs = useRef<Record<number, HTMLDivElement | null>>({});";
if(!s.includes(ref))throw Error("missing ref");
s=s.replace(ref,ref+`\n    const receipts = useChatReceipts("${group?"group":"personal"}",Number(chatId),currentUser?.id,messages,messageRefs);`);
s=s.replace("{formatDate(msg.created_at)}","{formatDate(msg.created_at)}{msg.user_id === currentUser?.id && !msg.is_deleted && <ReceiptMark receipt={receipts[msg.id]} />}");
s=s.replace("const notification = JSON.parse(event.data);",`const notification = JSON.parse(event.data);
            if(notification.type==="CHAT_RECEIPTS_CHANGED") window.dispatchEvent(new CustomEvent("sb-chat-receipts",{detail:notification.data}));
            if(notification.type==="CHAT_REACTIONS_CHANGED") window.dispatchEvent(new CustomEvent("sb-chat-reactions",{detail:notification.data}));
            if(notification.type==="CHAT_MESSAGE_EDITED" && notification.data.scope==="${group?"group":"personal"}" && Number(notification.data.chatId)===Number(chatId)) {const m=notification.data.message;setMessages(prev=>prev.map(x=>x.id===m.id?{...x,...m}:x));setTranslatedMessages(prev=>{const next={...prev};delete next[m.id];return next;});}
`);
return s;
}
for(const p of ['backend/server.js','backend/server.production.js'])if(fs.existsSync(p))fs.writeFileSync(p,patchServer(fs.readFileSync(p,'utf8')));
for(const [p,g] of [['src/pages/Chats.tsx',false],['src/pages/GroupChats.tsx',true]])fs.writeFileSync(p,patchPage(fs.readFileSync(p,'utf8'),g));

import fs from 'node:fs';
function patchUI(s,group){
if(s.includes("GITUS_CHAT_ACTIONS_UI_V1"))return s;
s='import { useChatActions } from "@/components/ChatActions";\n// GITUS_CHAT_ACTIONS_UI_V1\n'+s;
s=s.replace("    reply_to_id?: number | null;","    reply_to_id?: number | null;\n    forward_author?: string | null;\n    edited_at?: string | null;");
const anchor='const receipts = useChatReceipts(';
const i=s.indexOf(anchor),end=s.indexOf(';',i)+1;if(i<0)throw Error("missing receipts anchor");
s=s.slice(0,end)+`\n    const actions = useChatActions("${group?"group":"personal"}",Number(chatId),messages,currentUser?.id,rows=>setMessages(prev=>{const out=[...prev];for(const row of rows){const i=out.findIndex(m=>m.id===row.id);if(i>=0)out[i]={...out[i],...row};else out.push(row as ${group?"GroupMessage":"Message"});}return out;}));`+s.slice(end);
s=s.replace('{...replyGestures(() => { if (!msg.is_deleted) setReplyTarget(msg); })}','{...actions.gestures(msg,() => { if (!msg.is_deleted) setReplyTarget(msg); })}');
s=s.replace('{msg.reply_to_id ? <ReplyQuote','{msg.forward_author && !msg.is_deleted && <div className="mb-1 text-sm font-semibold opacity-85">{msg.forward_author}</div>}\n                                                {msg.reply_to_id ? <ReplyQuote');
s=s.replace('{formatDate(msg.created_at)}','{msg.edited_at && !msg.is_deleted ? "изм. " : ""}{formatDate(msg.created_at)}');
s=s.replace('{!msg.is_deleted && <ReplyAction onClick={() => setReplyTarget(msg)} />}','{!msg.is_deleted && actions.menuButton(msg)}');
s=s.replace('{isMessagePinned(msg) ? (','{!msg.is_deleted && actions.bar(msg)}\n                                                {isMessagePinned(msg) ? (');
s=s.replace('key={msg.id}\n                                            {...actions.gestures','key={msg.id}\n                                            {...actions.gestures');
const start=s.indexOf('{messages.map((msg) => { const expression');
const tail=s.slice(start);const marker='                                            <div\n                                                className={`';
const pos=tail.indexOf(marker);if(pos<0)throw Error("bubble marker");
s=s.slice(0,start)+tail.slice(0,pos)+`                                            {actions.selection.length>0 && !msg.is_deleted && <input type="checkbox" aria-label="Выбрать сообщение" className="mx-2 self-center" checked={actions.selection.includes(msg.id)} onChange={()=>actions.toggle(msg.id)} />}\n`+tail.slice(pos);
s=s.replace('<div ref={messagesEndRef} />','<div ref={messagesEndRef} />\n                                    {actions.render({onReply:id=>{const m=messages.find(x=>x.id===id);if(m)setReplyTarget(m);},onPin:id=>{const m=messages.find(x=>x.id===id);if(m)void handleTogglePinMessage(m);},onDelete:id=>{const m=messages.find(x=>x.id===id);if(m){setMessageToDelete(m);setShowDeleteOptions(true);}}})}');
const comp=s.indexOf('/* Поле ввода сообщения */');const p=s.indexOf('{replyTarget &&',comp);if(p<0)throw Error("reply composer");
s=s.slice(0,p)+`{actions.selection.length>0&&<div className="mb-2 flex items-center justify-between rounded-lg bg-muted p-2"><span>Выбрано: {actions.selection.length}</span><div className="flex gap-2"><Button onClick={actions.forwardSelected}>Переслать</Button><Button variant="ghost" onClick={actions.clearSelection}>Отмена</Button></div></div>}\n                                    `+s.slice(p);
return s;
}
for(const [p,g] of [['src/pages/Chats.tsx',false],['src/pages/GroupChats.tsx',true]])fs.writeFileSync(p,patchUI(fs.readFileSync(p,'utf8'),g));

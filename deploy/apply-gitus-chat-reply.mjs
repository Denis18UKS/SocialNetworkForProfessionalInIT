import fs from 'node:fs';
function required(s,a,b){if(typeof a==="string"?!s.includes(a):!a.test(s))throw Error("Missing "+a);return s.replace(a,b)}
function patchPage(s,group){
 if(s.includes("GITUS_REPLY_V1"))return s;
 const type=group?"GroupMessage":"Message";
 s=required(s,'import StickerBubble from "@/components/StickerBubble";','import StickerBubble from "@/components/StickerBubble";\n'+(s.includes('import ChatMessageText')?'':'import ChatMessageText from "@/components/ChatMessageText";\n')+'import { ReplyComposer, ReplyQuote, ReplyAction, useReplyGestures, isExpressionMessage } from "@/components/ChatReply";');
 s=required(s,'    sticker_id?: number | null;','    sticker_id?: number | null;\n    reply_to_id?: number | null;'+(group||s.includes('is_deleted?:')?'':'\n    is_deleted?: boolean | number;'));
 s=required(s,"    const [newMessage, setNewMessage] = useState('');",`    const [newMessage, setNewMessage] = useState('');
    // GITUS_REPLY_V1
    const [replyTarget, setReplyTarget] = useState<${type} | null>(null);
    const replyGestures = useReplyGestures();
    useEffect(() => { setReplyTarget(null); }, [chatId]);
    const clearSentReply = (id: number | null | undefined) => setReplyTarget(current => current?.id === id ? null : current);`);
 const active=group?"Number(selectedChat?.id || chatId)":"Number(chatId)";
 const chatField=group?"group_chat_id":"chat_id";
 const idExpr=`replyTarget && Number(replyTarget.${chatField}) === ${active} ? replyTarget.id : null`;
 s=required(s,/const sendMediaMessage = async \(file: File, messageText = newMessage\.trim\(\)\) => \{/,
 `const sendMediaMessage = async (file: File, messageText = newMessage.trim(), replyId = ${idExpr}) => {`);
 s=required(s,"formData.append('message', messageText);","formData.append('message', messageText);\n        if (replyId) formData.append('replyToId', String(replyId));");
 s=s.replace("sendMediaMessage(queue[index], index === 0 ? caption : '')",`sendMediaMessage(queue[index], index === 0 ? caption : '', index === 0 ? (${idExpr}) : null)`);
 s=required(s,/const sentMessage = await response\.json\(\);\s*setMessages\(prev => \[\.\.\.prev, sentMessage\]\);/,"const sentMessage = await response.json();\n            setMessages(prev => prev.some(m => m.id === sentMessage.id) ? prev : [...prev, sentMessage]);\n            clearSentReply(replyId);");
 s=required(s,`const sentMessage = await sendSticker('${group?"group":"personal"}', targetChatId, stickerId);`,`const replyId = ${idExpr};\n            const sentMessage = await sendSticker('${group?"group":"personal"}', targetChatId, stickerId, replyId);\n            clearSentReply(replyId);`);
 s=s.replace("setMessages((current) => [...current, sentMessage]);","setMessages(current => current.some(m => m.id === sentMessage.id) ? current : [...current, sentMessage]);");
 s=required(s,"const sendMessage = async () => {",`const sendMessage = async () => {\n        const replyId = ${idExpr};`);
 if(group)s=required(s,"JSON.stringify({ message: newMessage.trim() })","JSON.stringify({ message: newMessage.trim(), replyToId: replyId })");
 else s=required(s,"message: newMessage.trim()\n        };","message: newMessage.trim(),\n            replyToId: replyId\n        };");
 const start=s.indexOf("const sendMessage = async () => {");let tail=s.slice(start);
 tail=required(tail,/const sentMessage = await response\.json\(\);\s*setMessages\(prev => \[\.\.\.prev, sentMessage\]\);/,"const sentMessage = await response.json();\n            setMessages(prev => prev.some(m => m.id === sentMessage.id) ? prev : [...prev, sentMessage]);\n            clearSentReply(replyId);");s=s.slice(0,start)+tail;
 s=required(s,"{messages.map((msg) => (","{messages.map((msg) => { const expression = isExpressionMessage(msg); return (");
 s=required(s,`                                    ))}\n                                    <div ref={messagesEndRef}`,`                                    ); })}\n                                    <div ref={messagesEndRef}`);
 s=required(s,"key={msg.id}\n                                            ref=",`key={msg.id}\n                                            {...replyGestures(() => { if (!msg.is_deleted) setReplyTarget(msg); })}\n                                            ref=`);
 s=required(s,/\$\{msg\.user_id === currentUser\?\.id\s*\n\s*\? 'bg-\[#6E59A5\] text-white rounded-tr-none'/, "${expression ? 'bg-transparent text-foreground shadow-none !p-1' : msg.user_id === currentUser?.id\n                                                    ? 'bg-[#6E59A5] text-white rounded-tr-none'");
 s=required(s,"{msg.sticker_id ? <StickerBubble stickerId={Number(msg.sticker_id)} /> : null}",`{msg.reply_to_id ? <ReplyQuote message={messages.find(item => Number(item.id) === Number(msg.reply_to_id))} onJump={() => scrollToMessage(Number(msg.reply_to_id))} /> : null}\n                                                {msg.sticker_id && !msg.is_deleted ? <StickerBubble stickerId={Number(msg.sticker_id)} /> : null}`);
 if(s.includes("<div>{translatedMessages[msg.id] || msg.message}</div>"))s=s.replace("<div>{translatedMessages[msg.id] || msg.message}</div>",'<ChatMessageText text={expression ? msg.message : translatedMessages[msg.id] || msg.message} largeEmoji={expression && !msg.sticker_id} />');
 else s=required(s,/<ChatMessageText text=\{translatedMessages\[msg.id\] \|\| msg.message\}[^>]*\/>/,'<ChatMessageText text={expression ? msg.message : translatedMessages[msg.id] || msg.message} largeEmoji={expression && !msg.sticker_id} />');
 s=s.replace("<div className=\"text-xs opacity-70\">{msg.message}</div>",'<div className="text-xs opacity-70"><ChatMessageText text={msg.message} /></div>');
 s=s.replaceAll("messageTranscriptions[msg.id] && (","!expression && messageTranscriptions[msg.id] && (").replaceAll("translatedMessages[msg.id] && translatedMessages[msg.id] !== msg.message && (","!expression && translatedMessages[msg.id] && translatedMessages[msg.id] !== msg.message && (");
 // Find the actual text wrapper, preserving existing voice/deletion conditions.
 const messageGate=/\{([^\n{}]*\bmsg\.message\b[^\n{}]*?)\s*&&\s*\(\s*(?=<div className="space-y-1[^"]*">)/;
 s=required(s,messageGate,(_whole,condition)=>'{Boolean(!msg.sticker_id || msg.is_deleted) && '+condition.trim()+' && (\n                                                    ');
 s=s.replaceAll("msg.user_id === currentUser?.id ? 'text-white/70","!expression && msg.user_id === currentUser?.id ? 'text-white/70");
 s=required(s,'<div className="flex items-center gap-2 ml-2">\n                                                        <button','<div className="flex items-center gap-2 ml-2">\n                                                        {!msg.is_deleted && <ReplyAction onClick={() => setReplyTarget(msg)} />}\n                                                        <button');
 const composer=/<div(?: data-composer-controls="true")? className="flex min-w-0 items-end gap-1\.5 sm:gap-2">/;
 s=required(s,composer,`{replyTarget && Number(replyTarget.${chatField}) === ${active} && <ReplyComposer message={replyTarget} onCancel={() => setReplyTarget(null)} onJump={() => scrollToMessage(replyTarget.id)} />}\n                                    <div className="flex min-w-0 items-end gap-1.5 sm:gap-2">`);
 return s;
}
function patchBackend(s){
 if(s.includes("GITUS_REPLY_V1"))return s;
 s=required(s,"const { registerStickers } = require('./stickers');","const { registerStickers } = require('./stickers');\n// GITUS_REPLY_V1\nconst { validateChatReply } = require('./chat-replies.cjs');");
 const routes=[["/messages","personal",/`INSERT INTO messages \(chat_id, user_id, message, media\) VALUES \(\?, \?, \?, \?\)`/,"`INSERT INTO messages (chat_id, user_id, message, media, reply_to_id) VALUES (?, ?, ?, ?, ?)`",/\[chatId, userId, message, mediaUrl\]/,"[chatId, userId, message, mediaUrl, replyToId]"],["/messages/upload","personal",/`INSERT INTO messages \(chat_id, user_id, message, media, file_name, file_size\) VALUES \(\?, \?, \?, \?, \?, \?\)`/,"`INSERT INTO messages (chat_id, user_id, message, media, file_name, file_size, reply_to_id) VALUES (?, ?, ?, ?, ?, ?, ?)`",/\[chatId, userId, ([^,\n]+), mediaUrl, file\.originalname, file\.size\]/,"[chatId, userId, $1, mediaUrl, file.originalname, file.size, replyToId]"],["/group-chats/:chatId/messages","group",/`INSERT INTO group_chat_messages \(group_chat_id, user_id, message\)\s+VALUES \(\?, \?, \?\)`/,"`INSERT INTO group_chat_messages (group_chat_id, user_id, message, reply_to_id) VALUES (?, ?, ?, ?)`",/\[chatId, userId, message\]/,"[chatId, userId, message, replyToId]"],["/group-chats/:chatId/upload","group",/`INSERT INTO group_chat_messages\s+\(group_chat_id, user_id, message, media, file_name, file_size\)\s+VALUES \(\?, \?, \?, \?, \?, \?\)`/,"`INSERT INTO group_chat_messages (group_chat_id, user_id, message, media, file_name, file_size, reply_to_id) VALUES (?, ?, ?, ?, ?, ?, ?)`",/\[chatId, userId, messageText, mediaUrl, file\.originalname, file\.size\]/,"[chatId, userId, messageText, mediaUrl, file.originalname, file.size, replyToId]"]];
 for(const [route,scope,sql,newSql,args,newArgs] of routes){
  const pos=s.indexOf("app.post('"+route+"',");if(pos<0)throw Error(route);
  const end=s.indexOf("\n});",pos)+4;if(end<pos)throw Error("Route end "+route);
  let p=s.slice(pos,end);
  p=required(p,/const \[result\] = await db\.query\(\s*`INSERT INTO (?:messages|group_chat_messages)/,`const replyToId = await validateChatReply(db, '${scope}', chatId, userId, req.body?.replyToId);
        if (replyToId === false) return res.status(400).json({ message: 'Исходное сообщение недоступно' });
        $&`);
  p=required(p,sql,newSql);p=required(p,args,newArgs);
  if(route.endsWith("/upload"))p=required(p,"id: result.insertId,","id: result.insertId,\n            reply_to_id: replyToId,");
  else if(scope==="personal")p=required(p,"m.message, m.created_at, u.username","m.message, m.created_at, m.reply_to_id, u.username");
  s=s.slice(0,pos)+p+s.slice(end);
 }
 return s;
}
function patchStickers(s){
 if(s.includes("GITUS_REPLY_V1"))return s;
 s="const { validateChatReply } = require('./chat-replies.cjs');\n// GITUS_REPLY_V1\n"+s;
 s=required(s,"const participantIds = await assertScopeAccess(scope, chatId, req.user.id);","const participantIds = await assertScopeAccess(scope, chatId, req.user.id);\n            const replyToId = await validateChatReply(db, scope, chatId, req.user.id, req.body?.replyToId);\n            if (replyToId === false) return res.status(400).json({ message: 'Исходное сообщение недоступно' });");
 for(const table of ["messages","group_chat_messages"]){const col=table==="messages"?"chat_id":"group_chat_id";s=required(s,`INSERT INTO ${table} (${col}, user_id, message, sticker_id)\n                     VALUES (?, ?, '', ?)`,`INSERT INTO ${table} (${col}, user_id, message, sticker_id, reply_to_id)\n                     VALUES (?, ?, '', ?, ?)`);s=required(s,"[chatId, req.user.id, stickerId]","[chatId, req.user.id, stickerId, replyToId]");}
 return s;
}
function patchStickerClient(s){if(s.includes("replyToId?:"))return s;s=required(s,'chatId: number, stickerId: number) =>','chatId: number, stickerId: number, replyToId?: number | null) =>');return required(s,'JSON.stringify({ scope, chatId, stickerId })','JSON.stringify({ scope, chatId, stickerId, replyToId })')}
const plans = [['src/pages/Chats.tsx',s=>patchPage(s,false)],['src/pages/GroupChats.tsx',s=>patchPage(s,true)],['src/lib/stickers.ts',patchStickerClient],['backend/server.js',patchBackend],['backend/server.production.js',patchBackend],['backend/stickers.js',patchStickers]];
const updates = plans.filter(([p])=>fs.existsSync(p)).map(([p,fn])=>{try{return [p,fn(fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n'))];}catch(e){throw Error(p+': '+e.message);}});
for(const [p,s] of updates)fs.writeFileSync(p,s);
console.log('GITUS_REPLY_V1: applied to '+updates.length+' files');

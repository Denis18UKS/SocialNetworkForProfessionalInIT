import fs from 'node:fs';
import assert from 'node:assert/strict';
import ts from 'typescript';
function normalizeVoiceTextGate(s){
 const marker='<ChatMessageText text={expression ? msg.message : languageView.text(msg)}';
 const textPos=s.indexOf(marker);
 if(textPos<0)throw Error('Missing language message renderer');
 const divPos=s.lastIndexOf('<div className="space-y-1',textPos);
 if(divPos<0||textPos-divPos>500)throw Error('Missing language message wrapper');
 const prefix=s.slice(0,divPos);
 const match=prefix.match(/\{([^{}]+?)\s*&&\s*\(\s*$/);
 if(!match||!/\bmsg\.message\b/.test(match[1]))throw Error('Unrecognized message gate near language renderer: '+prefix.slice(-250));
 return s.slice(0,match.index)+'{Boolean(!msg.sticker_id || msg.is_deleted) && Boolean(msg.message) && Boolean(!isVoiceMessage(msg)) && (\n                                                    '+s.slice(divPos);
}
function dedupeInstalledVoice(s,scope){
 if(!s.includes("/* GITUS_VOICE_MEDIA_FIRST */"))return s;
 const src=ts.createSourceFile("Chat.tsx",s,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const marker=s.indexOf("/* GITUS_VOICE_MEDIA_FIRST */");
 let dedicated=null;const expressions=[];
 const owner=n=>{for(let p=n.parent;p;p=p.parent)if((ts.isArrowFunction(p)||ts.isFunctionExpression(p)||ts.isFunctionDeclaration(p))&&p.parameters.some(param=>ts.isIdentifier(param.name)&&param.name.text==="msg"))return p;return null;};
 function walk(n){if(ts.isJsxExpression(n)&&n.expression&&!ts.isJsxAttribute(n.parent)){
   const txt=n.expression.getText(src);
   if(n.getStart(src)>marker&&/isVoiceMessage\(msg\)\s*&&\s*!msg\.is_deleted/.test(txt)&&txt.includes("<ChatVoiceMessage")&&(!dedicated||n.getStart(src)<dedicated.getStart(src)))dedicated=n;
   if(/(?:VoiceMessageBubble|ChatVoiceMessage|\b\w*(?:Media|Attachment)\w*\(\s*msg\b)/i.test(txt)&&/\bmsg\b/.test(txt))expressions.push(n);
  }ts.forEachChild(n,walk);}
 walk(src);if(!dedicated)throw Error(scope+" dedicated voice renderer not found");
 const messageOwner=owner(dedicated);if(!messageOwner)throw Error(scope+" voice renderer outside message callback");
 const other=expressions.filter(n=>owner(n)===messageOwner&&n.getStart(src)>=dedicated.end&&!/^\s*!isVoiceMessage\(msg\)\s*&&/.test(n.expression.getText(src)));
 const outer=other.filter(n=>!other.some(x=>x!==n&&x.pos<=n.pos&&x.end>=n.end));
 // A parent already guarded by the previous patch protects its nested media expressions.
 const edits=outer.filter(n=>!expressions.some(x=>x!==n&&x.pos<=n.pos&&x.end>=n.end&&/^\s*!isVoiceMessage\(msg\)\s*&&/.test(x.expression.getText(src))));
 for(const n of edits.sort((a,b)=>b.getStart(src)-a.getStart(src))){const e=n.expression;s=s.slice(0,e.getStart(src))+"!isVoiceMessage(msg) && ("+e.getText(src)+")"+s.slice(e.end);}
 if(ts.createSourceFile("Chat.tsx",s,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX).parseDiagnostics.length>src.parseDiagnostics.length)throw Error(scope+" deduplication JSX failed");
 return s;
}
function routeVoiceMedia(s,scope){
 if(s.includes("// GITUS_VOICE_MEDIA_FIRST"))return s;
 if(s.includes("/* GITUS_VOICE_MEDIA_FIRST */"))return dedupeInstalledVoice(s,scope);
 // The message-text gate is already normalized by the language patch. It is
 // independent of how any previous deployment implemented attachments.
 const gate='{Boolean(!msg.sticker_id || msg.is_deleted) && Boolean(msg.message) && Boolean(!isVoiceMessage(msg)) && (';
 const at=s.indexOf(gate);
 if(at<0||s.indexOf(gate,at+gate.length)>=0)throw Error(scope+" normalized message gate missing or ambiguous");
 const source=ts.createSourceFile("Chat.tsx",s,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const candidates=[];
 function walk(node){
  if(ts.isJsxExpression(node)&&node.expression&&!ts.isJsxAttribute(node.parent)&&node.getStart(source)>at){
   let inMessage=false;
   for(let p=node.parent;p;p=p.parent){
    if((ts.isArrowFunction(p)||ts.isFunctionExpression(p)||ts.isFunctionDeclaration(p))&&p.parameters.some(param=>ts.isIdentifier(param.name)&&param.name.text==="msg")){inMessage=true;break;}
   }
   if(inMessage){
    const expr=node.expression.getText(source);
    if((/\bmsg\s*(?:\?\.|\.)\s*(?:media|file_path)\b/.test(expr)&&/VoiceMessageBubble|ChatVoiceMessage|renderDownloadLink|<video\b|<audio\b|render\w*Media|render\w*Attachment|<\w*(?:Media|Attachment)\w*\b/i.test(expr))||
       /\brender\w*(?:Media|Attachment)\w*\(\s*msg\s*[,)]/i.test(expr)){
     candidates.push(node);
    }
   }
  }
  ts.forEachChild(node,walk);
 }
 walk(source);
 const direct=candidates.filter(n=>/\b(?:VoiceMessageBubble|ChatVoiceMessage)\b/.test(n.expression.getText(source)));
 const pool=direct.length?direct:candidates;
 const outer=pool.filter(n=>!pool.some(other=>other!==n&&other.pos<=n.pos&&other.end>=n.end));
 // If the previous attachment renderer is recognizable, hide it for voice
 // only. Otherwise leave it intact; the dedicated voice block still works.
 if(outer.length===1){
  const expr=outer[0].expression;
  s=s.slice(0,expr.getStart(source))+'!isVoiceMessage(msg) && ('+expr.getText(source)+')'+s.slice(expr.end);
 }else console.log(scope+": legacy attachment renderer left unchanged ("+outer.length+" candidates); independent voice block enabled");
 const block=`{/* GITUS_VOICE_MEDIA_FIRST */}
 {isVoiceMessage(msg) && !msg.is_deleted && Boolean(msg.media || msg.file_path) ? (
 <div className="mt-2 min-w-0">
 <ChatVoiceMessage src={voiceAssetUrl(msg.media || msg.file_path)} scope="${scope}" chatId={Number(chatId)} messageId={msg.id} />
 <a className="mt-1 inline-block text-xs underline opacity-75" href={voiceAssetUrl(msg.media || msg.file_path)} download={msg.file_name || "voice-message"} target="_blank" rel="noopener noreferrer">Скачать аудио</a>
 </div>
 ) : null}
 `;
 const out=dedupeInstalledVoice('import {assetUrl as voiceAssetUrl} from "@/lib/settings";\n'+s.slice(0,at)+block+s.slice(at),scope);
 const parsed=ts.createSourceFile("Chat.tsx",out,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 if(parsed.parseDiagnostics.length>source.parseDiagnostics.length)throw Error(scope+" voice media JSX syntax check failed");
 return out;
}
function patchPage(s,scope){
 if(s.includes("GITUS_CHAT_LANGUAGE_V2"))return routeVoiceMedia(s.replace("useEffect(()=>()=>{recordingGeneration.current++;recordingCancelledRef.current=true;const recorder=mediaRecorder.current;if(recorder&&recorder.state!==\"inactive\")recorder.stop();recordingStream.current?.getTracks().forEach(t=>t.stop());if(timerRef.current)clearInterval(timerRef.current);recordingBusy.current=false;},[chatId]);","useEffect(()=>{setRecordingStarting(false);setIsRecording(false);setShowCancelRecording(false);setRecordingTime(0);return()=>{recordingGeneration.current++;recordingCancelledRef.current=true;const recorder=mediaRecorder.current;mediaRecorder.current=null;if(recorder&&recorder.state!==\"inactive\")recorder.stop();recordingStream.current?.getTracks().forEach(t=>t.stop());recordingStream.current=null;if(timerRef.current)clearInterval(timerRef.current);recordingBusy.current=false;};},[chatId]);"),scope);
 const req=(a,b)=>{if(typeof a==="string"?!s.includes(a):!a.test(s))throw Error(scope+" language patch missing "+a);s=s.replace(a,b);};
 // keep older state and setters in place for live patches, but no longer use their translation effect.
 const st=s.indexOf("    const startRecording = async () => {"),en=s.indexOf("    const cancelRecording = () => {",st);if(st<0||en<0)throw Error("recording anchors");
 const end=s.indexOf("\n    };",en)+7;if(end<7)throw Error("recording end");
 s=s.slice(0,st)+String.raw`    const recordingGeneration=useRef(0);
    const recordingBusy=useRef(false);
    const recordingStream=useRef<MediaStream|null>(null);
    const [recordingStarting,setRecordingStarting]=useState(false);
    useEffect(()=>{setRecordingStarting(false);setIsRecording(false);setShowCancelRecording(false);setRecordingTime(0);return()=>{recordingGeneration.current++;recordingCancelledRef.current=true;const recorder=mediaRecorder.current;mediaRecorder.current=null;if(recorder&&recorder.state!=="inactive")recorder.stop();recordingStream.current?.getTracks().forEach(t=>t.stop());recordingStream.current=null;if(timerRef.current)clearInterval(timerRef.current);recordingBusy.current=false;};},[chatId]);
    const startRecording = async () => {
        if(recordingBusy.current||!chatId)return;
        recordingBusy.current=true;setRecordingStarting(true);
        const generation=++recordingGeneration.current;
        let stream:MediaStream|null=null;
        try {
            setRecordingTime(0);recordingCancelledRef.current=false;voiceTranscriptRef.current="";
            stream=await navigator.mediaDevices.getUserMedia({audio:true});
            if(generation!==recordingGeneration.current){stream.getTracks().forEach(t=>t.stop());return;}
            recordingStream.current=stream;
            const preferred=["audio/mp4;codecs=mp4a.40.2","audio/mp4","audio/webm;codecs=opus","audio/ogg;codecs=opus"].find(m=>typeof MediaRecorder.isTypeSupported==="function"&&MediaRecorder.isTypeSupported(m));
            const recorder=preferred?new MediaRecorder(stream,{mimeType:preferred}):new MediaRecorder(stream);
            mediaRecorder.current=recorder;const chunks:Blob[]=[];
            recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
            recorder.onstop=()=>{
                const valid=generation===recordingGeneration.current&&!recordingCancelledRef.current;
                const mime=recorder.mimeType||chunks[0]?.type||"audio/webm";
                const ext=mime.includes("mp4")?"m4a":mime.includes("ogg")?"ogg":mime.includes("wav")?"wav":"webm";
                const blob=new Blob(chunks,{type:mime});
                stream?.getTracks().forEach(t=>t.stop());
                if(generation!==recordingGeneration.current)return;
                recordingStream.current=null;mediaRecorder.current=null;recordingBusy.current=false;setRecordingStarting(false);setIsRecording(false);setShowCancelRecording(false);setRecordingTime(0);
                if(timerRef.current)clearInterval(timerRef.current);
                if(valid&&blob.size>0)sendVoiceMessageRef.current(new File([blob],"voice-message."+ext,{type:mime,lastModified:Date.now()}));
                else if(valid)toast.error("Запись пустая");
            };
            recorder.onerror=()=>{recordingCancelledRef.current=true;stream?.getTracks().forEach(t=>t.stop());if(recorder.state!=="inactive")recorder.stop();toast.error("Ошибка записи голосового сообщения");};
            recorder.start();setRecordingStarting(false);setIsRecording(true);setShowCancelRecording(true);
            const started=Date.now();
            timerRef.current=setInterval(()=>{const seconds=Math.floor((Date.now()-started)/1000);setRecordingTime(seconds);if(seconds>=180&&recorder.state==="recording")recorder.stop();},250);
        }catch(error){stream?.getTracks().forEach(t=>t.stop());if(generation===recordingGeneration.current){recordingBusy.current=false;setRecordingStarting(false);setIsRecording(false);toast.error("Не удалось получить доступ к микрофону");}}
    };
    const stopRecording = () => {if(mediaRecorder.current?.state==="recording")mediaRecorder.current.stop();};
    const cancelRecording = () => {recordingCancelledRef.current=true;if(mediaRecorder.current?.state==="recording")mediaRecorder.current.stop();};
`+s.slice(end);
 req(/void sendMediaMessage\(file,\s*voiceTranscriptRef\.current\);/,"void sendMediaMessage(file, \"\");");
 req(/onMouseDown=\{startRecording\}\s*onMouseUp=\{stopRecording\}\s*onTouchStart=\{startRecording\}\s*onTouchEnd=\{stopRecording\}/,'type="button" disabled={recordingStarting} title={isRecording?"Завершить и отправить":"Записать голосовое"} aria-label={isRecording?"Завершить и отправить":"Записать голосовое"} onClick={()=>isRecording?stopRecording():void startRecording()}');
 req(/<Mic className=\{`w-5 h-5 \$\{isRecording \? 'text-red-600' : 'text-gray-500'\}`\} \/>/,'{isRecording?<SendHorizonal className="w-5 h-5 text-red-500"/>:<Mic className="w-5 h-5 text-gray-500"/>}');
 s=s.replaceAll("wav|webm|ogg|mp3","wav|webm|ogg|mp3|m4a|aac|opus|mp4");
 // Switch to recipient-side display without touching sending payload.
 const marker=s.indexOf("        if (!settings.autoTranslate) {");const begin=s.lastIndexOf("    useEffect(() => {",marker);
 const finish=s.indexOf("}, [messages, translatedMessages, translationSettingsVersion]);",marker);
 if(marker<0||begin<0||finish<0)throw Error("translation effect anchors");
 s=s.slice(0,begin)+`    const languageView=useChatLanguage("${scope}",Number(chatId),currentUser?.id,messages,isVoiceMessage,translationSettingsVersion);\n`+s.slice(finish+"}, [messages, translatedMessages, translationSettingsVersion]);".length);
 req(/<ChatMessageText text=\{expression \? msg\.message : translatedMessages\[msg.id\] \|\| msg.message\} largeEmoji=\{expression && !msg.sticker_id\} \/>/,'<ChatMessageText text={expression ? msg.message : languageView.text(msg)} largeEmoji={expression && !msg.sticker_id} />');
 req(/\{!expression && (?:Boolean\(messageTranscriptions\[msg.id\]\)|messageTranscriptions\[msg.id\]) && \(\s*<div[^>]*>Как читать: \{messageTranscriptions\[msg.id\]\}<\/div>\s*\)\}/,'');
 req(/\{!expression && (?:Boolean\(translatedMessages\[msg.id\]\)|translatedMessages\[msg.id\]) && translatedMessages\[msg.id\] !== msg.message && \(\s*<div[^>]*><ChatMessageText text=\{msg.message\} \/><\/div>\s*\)\}/,'');
 s=normalizeVoiceTextGate(s);
 s=routeVoiceMedia(s,scope);
 // Existing media renderer is preserved unchanged for non-voice attachments.
 req("actions.render({onReply:", "actions.render({onOriginal:languageView.toggle,canOriginal:languageView.canToggle,showingOriginal:languageView.showingOriginal,onReply:");
 return 'import {useChatLanguage} from "@/lib/chat-language";\nimport ChatVoiceMessage from "@/components/ChatVoiceMessage";\n// GITUS_CHAT_LANGUAGE_V2\n'+s;
}
function guest(s){if(s.includes("GITUS_CHAT_LANGUAGE_GUEST"))return s.replace("['/chat-actions/translate-message','/chat-actions/transcribe-voice'].includes(path)","['/chat-actions/translate-message','/chat-actions/transcribe-voice','/chat-actions/voice-waveform'].includes(path)");const anchor="   if(method==='GET'||method==='HEAD'){";if(!s.includes(anchor))throw Error("guest anchor");return s.replace(anchor,"   // GITUS_CHAT_LANGUAGE_GUEST\n   if(method==='POST'&&['/chat-actions/translate-message','/chat-actions/transcribe-voice','/chat-actions/voice-waveform'].includes(path)){await rate(uid,'chat-language',60,90);return next();}\n"+anchor);}
// Check the known VPS wrapper variants even when the checkout is already patched.
for(const gate of [
 'msg.message && (!isVoiceMessage(msg) || revealedVoiceTextIds[msg.id])',
 'Boolean(!msg.sticker_id || msg.is_deleted) && Boolean(msg.message) && Boolean(!isVoiceMessage(msg) || revealedVoiceTextIds[msg.id])',
 'Boolean(!msg.sticker_id || msg.is_deleted) && Boolean(msg.message) && (!isVoiceMessage(msg) || Boolean(revealedVoiceTextIds[msg.id]))',
 'Boolean(!msg.sticker_id || msg.is_deleted) && msg.message',
 'Boolean(!msg.sticker_id || msg.is_deleted) && Boolean(msg.message) && !isVoiceMessage(msg)'
]){
 const fixture='{'+gate+' && (\n<div className="space-y-1 text-sm"><ChatMessageText text={expression ? msg.message : languageView.text(msg)} /></div>\n)}';
 const result=normalizeVoiceTextGate(fixture);
 assert(result.startsWith('{Boolean(!msg.sticker_id || msg.is_deleted) && Boolean(msg.message) && Boolean(!isVoiceMessage(msg)) && ('));
 assert(!result.includes('revealedVoiceTextIds'));
 assert(result.endsWith('</div>\n)}'));
}
const messageGate='{Boolean(!msg.sticker_id || msg.is_deleted) && Boolean(msg.message) && Boolean(!isVoiceMessage(msg)) && (<div className="space-y-1"><ChatMessageText text={expression ? msg.message : languageView.text(msg)} /></div>)}';
for(const attachment of [
 '{Boolean(msg.media || msg.file_path) && (()=>{const mediaPath=msg.media; if(isVideoFile(ext))return <video/>;return <VoiceMessageBubble src={mediaPath}/>;})()}',
 '{renderMessageMedia(msg)}',
 '{someUnknownAttachmentRenderer(msg)}',
 ''
]){
 const input='const render=()=> <div>{messages.map(msg => <div>'+messageGate+attachment+'</div>)}</div>;';
 const output=routeVoiceMedia(input,'personal');
 assert(output.indexOf('messages.map(msg =>')<output.indexOf('GITUS_VOICE_MEDIA_FIRST'));
 assert(output.includes('<ChatVoiceMessage src={voiceAssetUrl(msg.media || msg.file_path)} scope="personal"'));
 assert(output.includes(messageGate));
 if(attachment.includes('someUnknownAttachmentRenderer'))assert(output.includes('!isVoiceMessage(msg) && (someUnknownAttachmentRenderer(msg))'));
 if(attachment.includes('renderMessageMedia'))assert(output.includes('!isVoiceMessage(msg) && (renderMessageMedia(msg))'));
 if(attachment.includes('VoiceMessageBubble'))assert(output.includes('!isVoiceMessage(msg) && (Boolean(msg.media'));
 assert.equal(routeVoiceMedia(output,'personal'),output);
 assert.equal(ts.createSourceFile("fixture.tsx",output,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX).parseDiagnostics.length,0);
}
console.log('Voice media dispatch compatibility checks passed');
console.log('Voice text gate compatibility checks passed');
function compactPage(s){
 s=s.replace(/(<ChatVoiceMessage\b[^>]*?)\s+filename=\{msg\.file_name \|\| undefined\}(\s*\/>)/g,"$1$2");
 s=s.replace(/(\s*<ChatVoiceMessage\b[^>]*\/>)\s*<a\b[^>]*\bdownload=\{msg\.file_name \|\| "voice-message"\}[^>]*>Скачать аудио<\/a>/g,"$1");
 s=s.replace(/\{renderDownloadLink\(\s*(<FileAudioIcon\b[^>]*\/>,\s*msg\.file_name \|\| 'Скачать аудио'\s*)\)\}/g,"{!voiceMessage && renderDownloadLink($1)}");
 return s;
}
const compactFixture='<ChatVoiceMessage src={mediaUrl} scope="personal" chatId={Number(chatId)} messageId={msg.id} filename={msg.file_name || undefined} />\n<a className="mt-1" href={mediaUrl} download={msg.file_name || "voice-message"} target="_blank">Скачать аудио</a>';
const compactResult=compactPage(compactFixture);assert(!compactResult.includes('filename='));assert(!compactResult.includes('Скачать аудио'));assert.equal(compactPage(compactResult),compactResult);
for(const [p,scope] of [['src/pages/Chats.tsx','personal'],['src/pages/GroupChats.tsx','group']]){const next=compactPage(patchPage(fs.readFileSync(p,'utf8'),scope));assert(!/download=\{msg\.file_name \|\| "voice-message"\}[^>]*>Скачать аудио/.test(next),scope+' legacy voice download remains');fs.writeFileSync(p,next);}
const p='backend/platform-guests.cjs';fs.writeFileSync(p,guest(fs.readFileSync(p,'utf8')));

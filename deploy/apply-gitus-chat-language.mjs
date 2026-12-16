import fs from 'node:fs';
import assert from 'node:assert/strict';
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
function routeVoiceMedia(s,scope){
 if(s.includes("// GITUS_VOICE_MEDIA_FIRST"))return s;
 // Dispatch voice by message metadata before any extension-based image/video/audio branch.
 // Do not assume which extensions or conditions the live site's media viewer uses.
 const mediaStart=s.search(/\bconst\s+mediaPath\s*=\s*msg\.(?:media|file_path)\b/);
 if(mediaStart<0)throw Error(scope+" media path declaration missing");
 const tail=s.slice(mediaStart);
 const url=tail.match(/^[ \t]*const\s+mediaUrl\s*=\s*[^\r\n]+;\s*(?=\r?\n)/m);
 if(!url||url.index>1800)throw Error(scope+" media URL declaration missing near mediaPath: "+tail.slice(0,350));
 const pos=mediaStart+url.index+url[0].length;
 const block=`\n                                                    // GITUS_VOICE_MEDIA_FIRST\n                                                    if (isVoiceMessage(msg)) return msg.is_deleted ? null : (\n                                                        <div className="mt-2 min-w-0">\n                                                            <ChatVoiceMessage src={mediaUrl} scope="${scope}" chatId={Number(chatId)} messageId={msg.id} />\n                                                            <a className="mt-1 inline-block text-xs underline opacity-75" href={mediaUrl} download={msg.file_name || "voice-message"} target="_blank" rel="noopener noreferrer">Скачать аудио</a>\n                                                        </div>\n                                                    );`;
 return s.slice(0,pos)+block+s.slice(pos);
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
            const preferred=["audio/webm;codecs=opus","audio/ogg;codecs=opus","audio/mp4"].find(m=>MediaRecorder.isTypeSupported(m));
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
 s=s.replace(/<VoiceMessageBubble\b[\s\S]*?\/>/,`<ChatVoiceMessage src={mediaUrl} scope="${scope}" chatId={Number(chatId)} messageId={msg.id} />`);
 req("actions.render({onReply:", "actions.render({onOriginal:languageView.toggle,canOriginal:languageView.canToggle,showingOriginal:languageView.showingOriginal,onReply:");
 return 'import {useChatLanguage} from "@/lib/chat-language";\nimport ChatVoiceMessage from "@/components/ChatVoiceMessage";\n// GITUS_CHAT_LANGUAGE_V2\n'+s;
}
function guest(s){if(s.includes("GITUS_CHAT_LANGUAGE_GUEST"))return s;const anchor="   if(method==='GET'||method==='HEAD'){";if(!s.includes(anchor))throw Error("guest anchor");return s.replace(anchor,"   // GITUS_CHAT_LANGUAGE_GUEST\n   if(method==='POST'&&['/chat-actions/translate-message','/chat-actions/transcribe-voice'].includes(path)){await rate(uid,'chat-language',60,90);return next();}\n"+anchor);}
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
for(const condition of [
 "if (['mp4', 'webm', 'ogg'].includes(ext))",
 "if (['webm','mp4','mov','mkv'].includes(ext) && !isVoiceMessage(msg))",
 "if (isVideoFile(ext))",
 "if (ext === 'mp4' || ext === 'webm')"
]){
 const input='const mediaPath = msg.media || msg.file_path || "";\n const mediaUrl = assetUrl(mediaPath);\n const ext = "webm";\n '+condition+' { return <video/>; }';
 const output=routeVoiceMedia(input,'personal');
 assert(output.includes(condition+' { return <video/>; }'));
 assert(output.indexOf('GITUS_VOICE_MEDIA_FIRST')<output.indexOf(condition));
 assert(output.includes('<ChatVoiceMessage src={mediaUrl} scope="personal"'));
 assert.equal(routeVoiceMedia(output,'personal'),output);
}
console.log('Voice media dispatch compatibility checks passed');
console.log('Voice text gate compatibility checks passed');
for(const [p,scope] of [['src/pages/Chats.tsx','personal'],['src/pages/GroupChats.tsx','group']])fs.writeFileSync(p,patchPage(fs.readFileSync(p,'utf8'),scope));
const p='backend/platform-guests.cjs';fs.writeFileSync(p,guest(fs.readFileSync(p,'utf8')));

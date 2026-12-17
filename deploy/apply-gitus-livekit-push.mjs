import fs from 'node:fs';
const marker='GITUS_LIVEKIT_PUSH_V1';
const read=p=>fs.readFileSync(p,'utf8');
const one=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Missing/ambiguous anchor: '+a.slice(0,120));return s.replace(a,()=>b);};
const out=new Map();
const backend='backend/server.production.js',lk='backend/livekit-calls.cjs',native='backend/native-fcm-push.js',provider='src/components/call/CallProvider.tsx',app='src/App.tsx',sw='public/sw.js';
let b=read(backend);
if(!b.includes(marker)){
 const line="require('./livekit-calls.cjs').registerLiveKitCalls({app, db, verifyToken, hasUserBlockBetween});";
 b=one(b,line,'// '+marker+'\nconst livekitPush=require("./livekit-push.cjs").register({app,db,verifyToken,nativeDispatch:n=>nativeFcmPush?.dispatch(n)});\nrequire("./livekit-calls.cjs").registerLiveKitCalls({app,db,verifyToken,hasUserBlockBetween,push:livekitPush});');
}
out.set(backend,b);
let l=read(lk);
if(!l.includes(marker)){
 l=one(l,'hasUserBlockBetween, config, sdk}','hasUserBlockBetween, config, sdk, push}');
 l=one(l,'  const now = () => Date.now();','  // '+marker+'\n  const now = () => Date.now();\n  const notify=(type,c,targets)=>{if(!push||!targets.length)return;try{void Promise.resolve(push.dispatch(type,c,targets)).catch(e=>console.warn("LiveKit push:",e.message));}catch(e){console.warn("LiveKit push:",e.message);}};');
 l=one(l,"invitationMode:'foreground'","invitationMode:push?'push-and-inbox':'foreground'");
 l=one(l,'    calls.delete(c.id); for (const id of c.members.keys()) release(c,id);','    notify("CALL_HANGUP",c,[...c.members.keys()].filter(id=>id!==c.host));\n    calls.delete(c.id); for (const id of c.members.keys()) release(c,id);');
 l=one(l,"    release(c,id);\n    const joined","    notify('CALL_HANGUP',c,[id]);\n    release(c,id);\n    const joined");
 l=one(l,'      res.status(201).json(await issue(c,id,req.callUser.username));','      const issued=await issue(c,id,req.callUser.username);\n      res.status(201).json(issued);\n      notify("CALL_INVITE",c,targets);');
 l=one(l,"    c.members.set(id,'joined'); c.lastSeen.set(id,now());","    c.members.set(id,'joined'); c.lastSeen.set(id,now());");
 const ac=l.split('\n').find(x=>x.includes('c.everAccepted=true;')&&x.includes('res.json(result)'));
 if(!ac)throw Error('Accept success missing');
 l=one(l,ac,ac.replace('res.json(result);','notify("CALL_HANGUP",c,[id]); res.json(result);'));
 l=one(l,"for(const [id,state] of c.members) if(state==='invited') release(c,id);","for(const [id,state] of c.members) if(state==='invited'){notify('CALL_HANGUP',c,[id]);release(c,id);}");
 const anchor="  let cleaning=false;";
 l=one(l,anchor,`  if(push)push.setDecline(async(callId,userId)=>{
    const c=calls.get(callId);
    if(!c||!c.ready||c.members.get(userId)!=='invited'||now()-c.created>60000)return false;
    await checkMembership(c,userId);
    if(!calls.has(c.id)||c.members.get(userId)!=='invited'||now()-c.created>60000)return false;
    await leave(c,userId);return true;
  });
`+anchor);
}
out.set(lk,l);
let n=read(native);
if(!n.includes(marker)){
 n=one(n,'        type,\n        title: presentation.title,','        // '+marker+'\n        type,\n        callId: data.callId,\n        expiresAt: data.expiresAt,\n        recipientId: data.recipientId,\n        livekit: data.livekit,\n        title: presentation.title,');
 n=one(n,"ttl: type === 'CALL_INVITE' ? '150s' : type === 'CALL_HANGUP' ? '60s' : '300s',","ttl: type === 'CALL_INVITE' && data.livekit ? Math.max(0,Math.min(60,Math.floor((Number(data.expiresAt)-Date.now())/1000)))+'s' : type === 'CALL_INVITE' ? '150s' : type === 'CALL_HANGUP' ? '60s' : '300s',");
 n=one(n,"await sendOne(row, type, data, presentation);","await sendOne(row, type, {...data,recipientId:Number(row.user_id)}, presentation);");
 n=one(n,"    if (type === 'CALL_INVITE') {\n        return data.mode === 'group'","    if (type === 'CALL_INVITE') {\n        if(data.livekit&&/^[a-f0-9-]{36}$/i.test(String(data.callId)))return '/?sb_call_id='+encodeURIComponent(data.callId);\n        return data.mode === 'group'");
 // A targeted hangup may originate from the caller or the recipient itself.
 n=one(n,".filter((id) => id > 0 && id !== senderId);",".filter((id) => id > 0 && (notification?.type === 'CALL_HANGUP' && data.livekit || id !== senderId));");
}
out.set(native,n);
let p=read(provider);
if(!p.includes(marker)){
 if(!p.includes('/livekit/inbox')||!p.includes('incomingRef.current'))throw Error('LiveKit call provider required');
 const anchor="  return <Context.Provider";
 const i=p.indexOf(anchor);if(i<0)throw Error('Call provider context anchor missing');
 p=p.slice(0,i)+`  // GITUS_LIVEKIT_PUSH_V1: deep links only act on the authenticated server inbox.
  useEffect(()=>{
    if(!isAuthenticated)return;
    const runAction=async()=>{
      const u=new URL(window.location.href),action=u.searchParams.get('sb_call_action'),id=u.searchParams.get('sb_call_id');
      if(!action||!id||!['answer','open','decline'].includes(action))return;
      if(!/^[a-f0-9-]{36}$/i.test(id))return;
      if(sessionRef.current)return;
      u.searchParams.delete('sb_call_action');u.searchParams.delete('sb_call_id');window.history.replaceState(window.history.state,'',u.toString());
      try{
        const data=await request<Inbox>('/livekit/inbox');
        if(data.state!=='invited'||data.call?.callId!==id){toast.info('Вызов уже завершён');return;}
        if(sessionRef.current||incomingRef.current&&incomingRef.current.callId!==id)return;
        setInvite(data.call);
        if(action==='answer')await acceptIncoming();
        else if(action==='decline')await request('/livekit/push/native-decline','POST',{callId:id});
      }catch{toast.error('Не удалось получить входящий звонок');}
    };
    const wake=()=>{void runAction();};
    const message=(e:MessageEvent)=>{if(e.data?.type!=='SB_LIVEKIT_PUSH_OPEN')return;const u=new URL(window.location.href);u.searchParams.set('sb_call_action',String(e.data.action||'open'));u.searchParams.set('sb_call_id',String(e.data.callId||''));window.history.replaceState(window.history.state,'',u.toString());wake();};
    wake();window.addEventListener('focus',wake);window.addEventListener('popstate',wake);navigator.serviceWorker?.addEventListener('message',message);
    return()=>{window.removeEventListener('focus',wake);window.removeEventListener('popstate',wake);navigator.serviceWorker?.removeEventListener('message',message);};
  },[isAuthenticated,setInvite,acceptIncoming,declineIncoming]);
`+p.slice(i);
}
out.set(provider,p);
let a=read(app);
if(!a.includes('import LiveKitPushRegistration')){
 const anchor="import PushCallRegistration from './components/PushCallRegistration';";
 if(a.includes(anchor))a=one(a,anchor,'import LiveKitPushRegistration from "./components/LiveKitPushRegistration";');
 else a=one(a,"import NativeAppBridge from './components/NativeAppBridge';","import NativeAppBridge from './components/NativeAppBridge';\nimport LiveKitPushRegistration from './components/LiveKitPushRegistration';");
 if(a.includes('<PushCallRegistration />'))a=one(a,'<PushCallRegistration />','<LiveKitPushRegistration />');
 else a=one(a,'<NativeAppBridge />','<NativeAppBridge />\n      <LiveKitPushRegistration />');
}
out.set(app,a);
let w=read(sw);
if(!w.includes(marker)){
 const anchor="  event.waitUntil((async () => {\n    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });";
 const idx=w.indexOf(anchor,w.indexOf("self.addEventListener('push'"));
 if(idx<0)throw Error('Service worker push anchor missing');
 w=w.slice(0,idx)+`  if(data.type==='sb-livekit-invite'||data.type==='sb-livekit-end'){
    event.waitUntil((async()=>{
      const id=String(data.callId||'');if(!/^[a-f0-9-]{36}$/i.test(id))return;
      const tag='sb-livekit-'+id;
      const state=await caches.open('sb-livekit-push-state-v1');
      const marker=new Request(new URL('/__sb_livekit_ended__/'+id,self.location.origin));
      const now=Date.now();
      if(data.type==='sb-livekit-end'){
        await state.put(marker,new Response(String(now+120000)));
        for(const n of await self.registration.getNotifications({tag}))n.close();
        return;
      }
      if(Number(data.expiresAt)<=now)return;
      const tombstone=await state.match(marker);if(tombstone&&Number(await tombstone.text())>now)return;
      for(const key of await state.keys()){const value=await state.match(key);if(!value||Number(await value.text())<=now)await state.delete(key);}
      const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
      if(windows.some(c=>c.visibilityState==='visible'&&c.focused))return; // Inbox renders the foreground call.
      const options={body:data.body||'',tag,icon:'/favicon.ico',badge:'/favicon.ico',requireInteraction:true,renotify:false,data:{type:'sb-livekit',callId:id,expiresAt:data.expiresAt,declineTicket:data.declineTicket}};
      const actions=[{action:'answer',title:'Ответить'},{action:'decline',title:'Отклонить'}];
      if(typeof Notification!=='undefined'&&Number(Notification.maxActions)>0){
        try{await self.registration.showNotification(data.title||'Входящий звонок SocialBird',{...options,actions:actions.slice(0,Notification.maxActions)});}
        catch{await self.registration.showNotification(data.title||'Входящий звонок SocialBird',options);}
      }else await self.registration.showNotification(data.title||'Входящий звонок SocialBird',options);
    })());return;
  }
`+w.slice(idx);
 const click="  notification.close();\n  if (action === 'dismiss') return;";
 w=one(w,click,`  notification.close();
  if(data.type==='sb-livekit'){
    event.waitUntil((async()=>{
      if(action==='decline'){
        if(data.declineTicket)await fetch('https://api.socialbird.ru/livekit/push/decline',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket:data.declineTicket}),credentials:'omit'}).catch(()=>{});
        return;
      }
      if(Number(data.expiresAt)<=Date.now())return;
      const u=new URL('/',self.location.origin);u.searchParams.set('sb_call_id',data.callId);u.searchParams.set('sb_call_action',action==='answer'?'answer':'open');
      const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
      const c=clients.find(c=>new URL(c.url).origin===self.location.origin);
      if(c){await c.focus();if(c.visibilityState==='visible')c.postMessage({type:'SB_LIVEKIT_PUSH_OPEN',callId:data.callId,action:action==='answer'?'answer':'open'});else await c.navigate(u.href);}
      else await self.clients.openWindow(u.href);
    })());return;
  }
  if (action === 'dismiss') return;
`);
 w=one(w,'  if (request.method !== \'GET\') return;',"  if (request.method !== 'GET') return;\n  if(new URL(request.url).pathname.startsWith('/livekit/'))return;");
 w='// '+marker+'\n'+w;
}
out.set(sw,w);
for(const [file,s] of out)fs.writeFileSync(file,s);
console.log(marker+' applied');

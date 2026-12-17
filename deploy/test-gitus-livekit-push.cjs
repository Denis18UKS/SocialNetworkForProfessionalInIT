'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {register}=require('../backend/livekit-push.cjs'),{registerLiveKitCalls}=require('../backend/livekit-calls.cjs');
const routes=new Map(),rooms=new Map(),webEvents=[],nativeEvents=[],subs=new Map(),users=[1,2,3,4,8].map(id=>({id,username:'user'+id,isBlocked:id===8?'заблокирован':null}));
const app={};for(const m of ['get','post','delete'])app[m]=(path,...handlers)=>routes.set(m+' '+path,handlers);
let guestRevoked=false;
const db={query:async(sql,args=[])=>{
 if(sql.startsWith('CREATE TABLE'))return [[]];
 if(sql.startsWith('INSERT INTO livekit_web_push')){const [uid,h,s]=args;subs.set(h,{id:subs.size+1,user_id:uid,subscription:s});return [{affectedRows:1}];}
 if(sql.startsWith('DELETE FROM livekit_web_push')){for(const [k,v] of subs)if((args.length===2&&v.user_id===args[0]&&k===args[1])||(args.length===1&&v.id===args[0]))subs.delete(k);return [{affectedRows:1}];}
 if(sql.includes('FROM livekit_web_push WHERE user_id IN'))return [[...subs.values()].filter(r=>args[0].includes(r.user_id))];
 if(sql.includes('FROM users WHERE id IN'))return [users.filter(u=>args.includes(u.id))];
 if(sql.includes('FROM users WHERE id'))return [users.filter(u=>u.id===args[0])];
 if(sql.includes('FROM friends'))return [[{}]];
 if(sql.includes('FROM chats'))return [[{id:12}]];
 if(sql.includes('sb_guest_accounts'))return [args[0]===4?[{revoked:guestRevoked?1:0,converted:0,expires:Math.floor(Date.now()/1000)+3600,invite_revoked:0,invite_expires:Math.floor(Date.now()/1000)+3600,role:'user'}]:[]];
 throw Error('Unexpected SQL '+sql);
}};
class RoomServiceClient{
 async listRooms(){return [...rooms.keys()].map(name=>({name}));}
 async createRoom({name}){rooms.set(name,[]);}
 async deleteRoom(name){rooms.delete(name);}
 async removeParticipant(){}
 async listParticipants(name){return rooms.get(name)||[];}
}
class AccessToken{constructor(k,s,opts){this.opts=opts;}addGrant(g){this.grant=g;}async toJwt(){return 'mock-token';}}
const auth=(req,res,next)=>req.user?next():res.status(401).json({message:'Unauthorized'});
const push=register({app,db,verifyToken:auth,nativeDispatch:async n=>nativeEvents.push(n),webPush:{setVapidDetails(){},sendNotification:async(s,p,o)=>webEvents.push({endpoint:s.endpoint,payload:JSON.parse(p),options:o})},config:{publicKey:'test',privateKey:'test',actionSecret:'a'.repeat(96)}});
const live=registerLiveKitCalls({app,db,verifyToken:auth,hasUserBlockBetween:async()=>false,config:{key:'test',secret:'test',internalUrl:'http://localhost',publicUrl:'wss://example.test'},sdk:{RoomServiceClient,AccessToken},push});
const req=(method,path,user,body={},id)=>new Promise((resolve,reject)=>{
 let status=200;
 const request={user:typeof user==='number'?{id:user}:user,platformGuest:user?.validatedGuest?{user_id:user.id}:undefined,body,params:{id}};
 const res={headersSent:false,set(){return this;},setHeader(){},status(s){status=s;return this;},json(data){this.headersSent=true;resolve({status,data});}};
 const handlers=routes.get(method+' '+path);if(!handlers)return reject(Error('Missing route '+path));let i=0;
 function next(e){if(e)return reject(e);try{const p=handlers[i++](request,res,next);if(p?.catch)p.catch(reject);}catch(e){reject(e);}}
 next();
});
const start=(u,target)=>req('post','/livekit/calls',u,{mode:'private',kind:'voice',chatId:12,targetIds:[target]});
const inbox=u=>req('get','/livekit/inbox',u);
const accept=(u,id)=>req('post','/livekit/calls/:id/accept',u,{},id);
const decline=(u,id)=>req('post','/livekit/push/native-decline',u,{callId:id});
const flush=()=>new Promise(r=>setTimeout(r,25));
let passed=0;
const test=async(name,fn)=>{await fn();passed++;console.log('PASS',name);};
const ecdh=crypto.createECDH('prime256v1');ecdh.generateKeys();
const sub={endpoint:'https://fcm.googleapis.com/fcm/send/test-only',keys:{p256dh:ecdh.getPublicKey().toString('base64url'),auth:crypto.randomBytes(16).toString('base64url')}};
(async()=>{try{
 await test('anonymous subscription denied',async()=>assert.equal((await req('post','/livekit/push/subscribe',null,{subscription:sub})).status,401));
 await test('untrusted push endpoint denied',async()=>assert.equal((await req('post','/livekit/push/subscribe',2,{subscription:{...sub,endpoint:'https://127.0.0.1/test'}})).status,400));
 await test('blocked and unvalidated guest subscriptions denied',async()=>{assert.equal((await req('post','/livekit/push/subscribe',8,{subscription:sub})).status,403);assert.equal((await req('post','/livekit/push/subscribe',{id:4,scope:'platform-guest'},{subscription:sub})).status,403);});
 await test('validated guest can subscribe and revoked guest cannot',async()=>{
  const guest={id:4,scope:'platform-guest',validatedGuest:true};
  const gs={...sub,endpoint:'https://web.push.apple.com/test-guest'};
  assert.equal((await req('post','/livekit/push/subscribe',guest,{subscription:gs})).status,200);
  const c={id:crypto.randomUUID(),created:Date.now(),host:1,participants:[users[0]],kind:'voice',mode:'private',chatId:12};
  await push.dispatch('CALL_INVITE',c,[4]);assert.ok(webEvents.some(e=>e.payload.callId===c.id));
  guestRevoked=true;const denied={...c,id:crypto.randomUUID()};await push.dispatch('CALL_INVITE',denied,[4]);
  assert.ok(!webEvents.some(e=>e.payload.callId===denied.id));assert.equal((await req('post','/livekit/push/subscribe',guest,{subscription:gs})).status,403);
  guestRevoked=false;await req('delete','/livekit/push/subscribe',guest,{endpoint:gs.endpoint});webEvents.length=0;nativeEvents.length=0;
 });
 await test('valid web push subscription',async()=>assert.equal((await req('post','/livekit/push/subscribe',2,{subscription:sub})).status,200));
 let id,ticket;
 await test('caller creates LiveKit invite and both transports are targeted',async()=>{
  const r=await start(1,2);assert.equal(r.status,201);id=r.data.call.callId;await flush();
  assert.equal((await inbox(2)).data.state,'invited');assert.equal((await inbox(3)).data.call,null);
  assert.equal(nativeEvents.length,1);assert.deepEqual(nativeEvents[0].data.targetIds,[2]);assert.equal(nativeEvents[0].data.callId,id);
  assert.equal(webEvents.length,1);assert.equal(webEvents[0].payload.callId,id);assert.ok(webEvents[0].options.TTL<=60);ticket=webEvents[0].payload.declineTicket;
 });
 await test('another account cannot decline',async()=>{assert.equal((await decline(3,id)).data.ok,false);assert.equal((await inbox(2)).data.state,'invited');});
 await test('tampered ticket refused',async()=>assert.equal((await req('post','/livekit/push/decline',null,{ticket:ticket+'x'})).status,403));
 await test('scoped web decline closes incoming call',async()=>{
  assert.equal((await req('post','/livekit/push/decline',null,{ticket})).data.ok,true);await flush();
  assert.equal((await inbox(1)).data.call,null);assert.ok(webEvents.some(e=>e.payload.type==='sb-livekit-end'&&e.payload.callId===id));
 });
 await test('duplicate decline idempotent',async()=>assert.equal((await req('post','/livekit/push/decline',null,{ticket})).data.ok,false));
 await test('accept closes ringing notification and stale decline cannot end accepted call',async()=>{
  const r=await start(3,2);assert.equal(r.status,201);id=r.data.call.callId;await flush();
  assert.equal((await accept(2,id)).status,200);await flush();
  assert.equal((await decline(2,id)).data.ok,false);assert.equal((await inbox(2)).data.state,'joined');
  assert.ok(webEvents.some(e=>e.payload.type==='sb-livekit-end'&&e.payload.callId===id));
  await req('post','/livekit/calls/:id/leave',3,{},id);
 });
 await test('expired invite is never dispatched',async()=>{
  // Other calls may still be delivering asynchronous hangups. Identify only this invite.
  const expiredId=crypto.randomUUID();
  await push.dispatch('CALL_INVITE',{id:expiredId,created:Date.now()-61000,host:1,participants:[users[0]],kind:'voice',chatId:12},[2]);
  assert.equal(nativeEvents.filter(e=>e.data?.callId===expiredId).length,0);
  assert.equal(webEvents.filter(e=>e.payload?.callId===expiredId).length,0);
 });
 await test('fresh invite still reaches both transports after expiry check',async()=>{
  const freshId=crypto.randomUUID();
  await push.dispatch('CALL_INVITE',{id:freshId,created:Date.now(),host:1,participants:[users[0]],kind:'voice',chatId:12,mode:'private'},[2]);
  assert.equal(nativeEvents.filter(e=>e.data?.callId===freshId&&e.type==='CALL_INVITE').length,1);
  assert.equal(webEvents.filter(e=>e.payload?.callId===freshId&&e.payload.type==='sb-livekit-invite').length,1);
 });
 console.log(passed+' LiveKit push mock tests passed');
 }finally{live.close();}})().catch(e=>{console.error(e);process.exitCode=1;});

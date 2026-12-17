'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {register}=require('../backend/livekit-push.cjs');
const routes=new Map(),subs=new Map(),events=[],native=[];
let revoked=false,expired=false,blocked=false;
const app={};for(const method of ['get','post','delete'])app[method]=(path,...handlers)=>routes.set(method+' '+path,handlers);
const db={query:async(sql,args=[])=>{
 if(sql.startsWith('CREATE TABLE'))return [[]];
 if(sql.startsWith('SELECT id,isBlocked FROM users'))return [[{id:args[0],isBlocked:blocked?'заблокирован':null}]];
 if(sql.includes('FROM sb_guest_accounts'))return [[{revoked:Number(revoked),converted:0,expires:Math.floor(Date.now()/1000)+(expired?-1:3600),invite_revoked:0,invite_expires:Math.floor(Date.now()/1000)+3600,role:'user'}]];
 if(sql.startsWith('INSERT INTO livekit_web_push')){subs.set(args[1],{id:1,user_id:args[0],subscription:args[2]});return [{affectedRows:1}];}
 if(sql.startsWith('SELECT id,user_id,subscription'))return [[...subs.values()].filter(s=>args[0].includes(s.user_id))];
 if(sql.startsWith('DELETE FROM livekit_web_push')){subs.delete(args[1]);return [{affectedRows:1}];}
 throw Error('Unexpected SQL '+sql);
}};
const auth=(req,res,next)=>req.user?next():res.status(401).json({});
const push=register({app,db,verifyToken:auth,nativeDispatch:async v=>native.push(v),webPush:{setVapidDetails(){},sendNotification:async(_,p)=>events.push(JSON.parse(p))},config:{publicKey:'test',privateKey:'test',actionSecret:'a'.repeat(96)}});
const request=(method,path,user,body={},validated=false)=>new Promise((resolve,reject)=>{
 const req={user,body,platformGuest:validated?{user_id:user.id}:undefined};
 let status=200;
 const res={headersSent:false,set(){return this},status(s){status=s;return this},json(data){this.headersSent=true;resolve({status,data})}};
 const list=routes.get(method+' '+path);let i=0;
 const next=e=>{if(e)return reject(e);try{const p=list[i++](req,res,next);if(p?.catch)p.catch(reject);}catch(e){reject(e)}};
 next();
});
(async()=>{
 const ecdh=crypto.createECDH('prime256v1');ecdh.generateKeys();
 const sub={endpoint:'https://web.push.apple.com/test',keys:{p256dh:ecdh.getPublicKey().toString('base64url'),auth:crypto.randomBytes(16).toString('base64url')}};
 const guest={id:4,scope:'platform-guest'},subscribe=(user=guest,validated=true)=>request('post','/livekit/push/subscribe',user,{subscription:sub},validated);
 assert.equal((await subscribe(null,false)).status,401);
 assert.equal((await subscribe(guest,false)).status,403);
 assert.equal((await subscribe({id:4,scope:'admin-desktop'},false)).status,403);
 assert.equal((await subscribe()).status,200);
 const call=()=>({id:crypto.randomUUID(),created:Date.now(),host:1,participants:[{id:1,username:'Caller'}],kind:'video',mode:'private',chatId:12});
 const first=call();await push.dispatch('CALL_INVITE',first,[4]);assert.equal(events.length,1);assert.equal(native.length,1);
 let declined=false;push.setDecline(async(id,uid)=>{declined=id===first.id&&uid===4;return declined;});
 assert.equal((await request('post','/livekit/push/decline',null,{ticket:events[0].declineTicket})).data.ok,true);assert.ok(declined);
 for(const kind of ['revoked','expired','blocked']){
  revoked=kind==='revoked';expired=kind==='expired';blocked=kind==='blocked';declined=false;
  assert.equal((await subscribe()).status,403,kind);
  await push.dispatch('CALL_INVITE',call(),[4]);assert.equal(events.length,1,kind);assert.equal(native.length,1,kind);
  assert.equal((await request('post','/livekit/push/decline',null,{ticket:events[0].declineTicket})).status,403,kind);assert.equal(declined,false,kind);
 }
 console.log('GITUS_GUEST_PUSH_TEST_OK: validated guest, Apple endpoint, anonymous/admin/unvalidated rejection, revocation, expiry, blocked user, signed decline');
})().catch(e=>{console.error(e);process.exitCode=1;});

import fs from 'node:fs';
function patchGuest(s){if(s.includes("GITUS_GUEST_HISTORY_V1"))return s.replace('createGuestHistory({app,db,admin,wrap,transporter});','createGuestHistory({app,db,admin,wrap,transporter,disconnect});');const anchor=" function routes(){";if(!s.includes(anchor))throw Error("guest routes anchor missing");return s.replace(anchor,anchor+"\n  // GITUS_GUEST_HISTORY_V1\n  require('./guest-history.cjs').createGuestHistory({app,db,admin,wrap,transporter,disconnect});");}
function patchGuestActions(s){
 if(s.includes("GITUS_GUEST_CHAT_ACTIONS_V1"))return s;
 const anchor="   if(method==='GET'||method==='HEAD'){";
 if(!s.includes(anchor))throw Error("guest read anchor");
 return s.replace(anchor,String.raw`   // GITUS_GUEST_CHAT_ACTIONS_V1: preserve guest limits for new message actions.
   if(method==='POST'&&['/chat-actions/receipts/ack','/chat-actions/receipts/list','/chat-actions/reactions/list'].includes(path)){await rate(uid,'chat-state',60,90);return next();}
   if(method==='GET'&&(path==='/chat-actions/reaction-library'||/^\/chat-actions\/reaction-image\/\d+$/.test(path)))return next();
   if(method==='POST'&&path==='/chat-actions/reactions/set'){await rate(uid,'chat-reactions',60,30);await rate(uid,'chat-reactions-day',86400,300);return next();}
   if(method==='POST'&&path==='/chat-actions/edit'){const m=req.body?.message;if(typeof m!=='string'||m.length>2000||/@(?:everyone|all)\b/i.test(m))fail(400,'Гостям доступны сообщения до 2000 символов без массовых упоминаний.');await rate(uid,'message-minute',60,limits.messagesPerMinute);await rate(uid,'message-day',86400,limits.messagesPerDay);return next();}
`+anchor);
}
const p='backend/platform-guests.cjs';fs.writeFileSync(p,patchGuestActions(patchGuest(fs.readFileSync(p,'utf8'))));

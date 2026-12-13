import fs from 'node:fs';
const files=['backend/socialbird-final-platform.js','backend/cinema-stream.js','src/pages/CinemaParty.tsx','src/pages/CinemaPartyRoom.tsx','src/pages/Login.tsx'];
const sources=Object.fromEntries(files.map(f=>[f,fs.readFileSync(f,'utf8')]));
const required=(s,old,next)=>{if(!s.includes(old))throw Error('Missing C-Party integration point: '+String(old).slice(0,120));return s.replace(old,next);};
let [b,stream,create,room,login]=files.map(f=>sources[f]);
if(!b.includes('GITUS_CPARTY_GUESTS_V1')){
 b='// GITUS_CPARTY_GUESTS_V1\nconst cpartyGuests=require("./cparty-guests.cjs");\n'+b;
 const stateAnchor="    app.get('/cinema/rooms/:id', auth, async (req, res) => {";
 b=required(b,stateAnchor,'    const cpartyGuestRuntime=cpartyGuests.registerGuestRooms({app,db,auth,getUserId,ensureSchema,loadRoomForViewer});\n'+stateAnchor);
 b=required(b,'        res.status(201).json({ id: result.insertId, roomName, visibility, inviteToken,','        if(req.body?.allowGuests===true) await cpartyGuests.setGuestSettings(db,result.insertId,req.body);\n        res.status(201).json({ id: result.insertId, roomName, visibility, inviteToken,');
 b=required(b,'res.json({ ...room, effective_position:', 'res.json({ ...room, viewer_ticket: cpartyGuests.memberTicket(room,getUserId(req)), effective_position:');
 b=required(b,'        res.json({ ended: true });','        await cpartyGuests.ensureGuestSchema(db);\n        await cpartyGuestRuntime.closeRoom({id:Number(req.params.id)});\n        res.json({ ended: true });');
 b=required(b,'const after = Math.max(0, Number(req.query.after || 0));','const after = Math.max(0, Number(req.query.after || 0));\n        await cpartyGuests.ensureGuestSchema(db);');
 b=required(b,'SELECT m.id, m.user_id, m.message, m.created_at, u.username, u.avatar\n            FROM cinema_room_messages m LEFT JOIN users u ON u.id = m.user_id\n            WHERE m.room_id','SELECT m.id, m.user_id, m.message, m.created_at, COALESCE(CONCAT(g.display_name, " (гость)"),u.username) AS username, u.avatar\n            FROM cinema_room_messages m LEFT JOIN users u ON u.id = m.user_id LEFT JOIN cinema_guest_message_authors g ON g.message_id=m.id\n            WHERE m.room_id');
}
if(!stream.includes('GITUS_CPARTY_STREAM_GATE_V1')){
 stream='// GITUS_CPARTY_STREAM_GATE_V1\nconst {authorizeStream}=require("./cparty-guests.cjs");\n'+stream;
 stream=required(stream,'SELECT r.id, r.visibility, r.invite_token, r.media_url,','SELECT r.id, r.is_active, r.visibility, r.invite_token, r.media_url,');
 const original="        if (room.visibility === 'private' && String(req.query.invite || '') !== String(room.invite_token || '')) return res.status(403).end();";
 stream=required(stream,original,'        try { if(!await authorizeStream(db,room,req,res)) return res.status(403).end(); } catch(error) { console.error("C-Party stream authorization:",error.message); return res.status(503).end(); }\n        res.setHeader("Referrer-Policy","no-referrer");');
 stream=stream.replace("room.visibility === 'private' ? 'private, no-store' : 'private, max-age=60'","'private, no-store'");
}
if(!create.includes('GITUS_CPARTY_GUEST_CREATE_V1')){
 create='// GITUS_CPARTY_GUEST_CREATE_V1\nimport { CPartyGuestOptions } from "@/components/CPartyGuestSettings";\n'+create;
 const state=/  const \[chatEnabled, setChatEnabled\] = useState\(true\);/;
 if(!state.test(create))throw Error('Room creation chat state missing');
 create=create.replace(state,m=>m+'\n  const [guestSettings,setGuestSettings]=useState({allowGuests:false,guestChat:false});');
 create=required(create,'JSON.stringify({ roomName: roomName.trim(), visibility, chatEnabled,','JSON.stringify({ ...guestSettings, roomName: roomName.trim(), visibility, chatEnabled,');
 const line=create.split('\n').find(l=>l.includes('Включить чат комнаты')&&l.includes('setChatEnabled'));
 if(!line)throw Error('Room creation chat control missing');
 create=required(create,line,line+'\n              <CPartyGuestOptions value={guestSettings} onChange={setGuestSettings}/>');
}
if(!room.includes('GITUS_CPARTY_GUEST_ROOM_V1')){
 room='// GITUS_CPARTY_GUEST_ROOM_V1\nimport CPartyGuestEntry from "@/pages/CPartyGuestEntry";\nimport CPartyGuestSettings from "@/components/CPartyGuestSettings";\nimport { useAuth as useCPartyAuth } from "@/pages/AuthContext";\n'+room;
 room=required(room,'  invite_token?: string;','  invite_token?: string;\n  viewer_ticket?: string;');
 const line=room.split('\n').find(l=>l.includes('const streamUrl = useMemo(')&&l.includes('/cinema/stream/'));
 if(!line)throw Error('Cannot locate existing player URL');
 const helper='  const streamWithTicket=(url:string)=>url+(url.includes("?")?"&":"?")+"viewer="+encodeURIComponent(room?.viewer_ticket||"");\n';
 const parse=/^(\s*const streamUrl = useMemo\(\(\) => )(.+)(, \[[^\]]*\]\);)$/;
 const match=line.match(parse);if(!match)throw Error('Unsupported stream useMemo format');
 const newLine=match[1]+'streamWithTicket('+match[2]+')'+match[3].replace(']);',', room?.viewer_ticket]);');
 room=required(room,line,helper+newLine);
 room=room.split('\n').map(l=>{
  if(!l.includes('/cinema/stream/')||l.includes('const streamUrl = useMemo'))return l;
  const assignment=l.match(/^(\s*const\s+\w+\s*=\s*)(\x60[^;]+\x60)(;.*)$/);
  if(assignment)return assignment[1]+'streamWithTicket('+assignment[2]+')'+assignment[3];
  throw Error('Unhandled C-Party stream expression: '+l.slice(0,150));
 }).join('\n');
 const bodyAnchor='<div className="mx-auto w-full max-w-[1500px] space-y-3">';
 room=required(room,bodyAnchor,bodyAnchor+'\n      {room.is_owner && <CPartyGuestSettings roomId={roomId} authorization={headers.Authorization}/>}');
 room=required(room,'export default CinemaPartyRoom;','const CinemaPartyRoomEntry=()=>{ const {isAuthenticated}=useCPartyAuth(); const hasToken=!!localStorage.getItem("token"); return isAuthenticated&&hasToken?<CinemaPartyRoom/>:hasToken?<div className="p-6 text-center">Подключаемся…</div>:<CPartyGuestEntry/>; };\nexport default CinemaPartyRoomEntry;');
}
if(!login.includes('GITUS_CPARTY_GUEST_RETURN_V1')){
 login='// GITUS_CPARTY_GUEST_RETURN_V1\nimport { takeCPartyReturn } from "@/lib/cparty-guest-return";\n'+login;
 if(login.includes('const archiveShareReturn = takeArchiveShareReturn();'))login=required(login,'const archiveShareReturn = takeArchiveShareReturn();','const archiveShareReturn = takeCPartyReturn() || takeArchiveShareReturn();');
 else login=required(login,'if (data.user.role === "admin") {','const cpartyReturn=takeCPartyReturn();\n        if(cpartyReturn){navigate(cpartyReturn,{replace:true});} else if (data.user.role === "admin") {');
}
// Remove voice UI from installations that already have the original guest markers.
room=room.replace(/^import CPartyRoomVoice from "@\/components\/CPartyRoomVoice";\r?\n/m,"").replace(/^\s*<CPartyRoomVoice roomId=\{roomId\} authorization=\{headers\.Authorization\} invite=\{invite\}\/>\r?\n/m,"\n");
create=create.replace(",guestVoice:false","");
if(room.includes("CPartyRoomVoice")||create.includes("guestVoice"))throw Error("Unexpected C-Party voice integration; aborting rather than overwriting local edits");
[ b,stream,create,room,login ].forEach((s,i)=>fs.writeFileSync(files[i],s));
console.log('Guest access, protected stream, shared chat and room owner controls wired');

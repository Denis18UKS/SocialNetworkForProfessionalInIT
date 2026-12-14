import fs from 'node:fs';
function patchGuest(s){if(s.includes("GITUS_GUEST_HISTORY_V1"))return s;const anchor=" function routes(){";if(!s.includes(anchor))throw Error("guest routes anchor missing");return s.replace(anchor,anchor+"\n  // GITUS_GUEST_HISTORY_V1\n  require('./guest-history.cjs').createGuestHistory({app,db,admin,wrap,transporter});");}
const p='backend/platform-guests.cjs';fs.writeFileSync(p,patchGuest(fs.readFileSync(p,'utf8')));

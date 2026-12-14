#!/usr/bin/env bash
# Existing SocialBird Firebase project only; never prints or uploads the service account.
set -Eeuo pipefail
umask 077
[[ $EUID -eq 0 ]] || { echo "Run on VPS as root";exit 1; }
[[ $# -le 1 ]] || { echo "Usage: $0 [local-service-account.json]";exit 2; }
APP=/opt/socialbird/current
TARGET=/etc/socialbird/firebase-service-account.json
PROJECT=socialbird-ru-260823-4cd5
PM2_HOME=/var/lib/socialbird/.pm2
command -v node >/dev/null
command -v sudo >/dev/null
command -v curl >/dev/null
id socialbird >/dev/null
# Read the actual daemon process setting without exposing any other environment entries.
pid=""
if [[ -r "$PM2_HOME/pids/socialbird-api-0.pid" ]]; then pid=$(cat "$PM2_HOME/pids/socialbird-api-0.pid"); fi
if [[ "$pid" =~ ^[0-9]+$ && -r "/proc/$pid/environ" ]]; then
  override=$(tr '\0' '\n' < "/proc/$pid/environ" | sed -n 's/^FCM_SERVICE_ACCOUNT_FILE=//p' | head -n1)
  if [[ -n "$override" && "$override" != "$TARGET" ]]; then
    echo "The running API uses a non-default FCM_SERVICE_ACCOUNT_FILE. Resolve that PM2 setting before using this installer." >&2
    exit 2
  fi
fi
valid(){ node - "$1" "$PROJECT" <<'JS'
const fs=require('node:fs'),nodeCrypto=require('node:crypto');
try{
 const s=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
 if(s.type!=='service_account'||s.project_id!==process.argv[3]||typeof s.client_email!=='string'||!s.client_email.endsWith('.gserviceaccount.com')||s.token_uri!=='https://oauth2.googleapis.com/token'||nodeCrypto.createPrivateKey(s.private_key).asymmetricKeyType!=='rsa')process.exit(1);
}catch{process.exit(1);}
JS
}
source=""
if [[ $# == 1 ]]; then
  [[ -f "$1" && ! -L "$1" ]] || { echo "Local credential file not found or is a symlink" >&2;exit 2; }
  valid "$1" || { echo "File is not a valid service account for the existing Firebase project" >&2;exit 2; }
  source="$1"
elif [[ -f "$TARGET" && ! -L "$TARGET" ]] && valid "$TARGET"; then
  source="$TARGET"
  echo "Found the existing Firebase service account."
else
  # Only look for the exact old filename within SocialBird configuration/backups.
  while IFS= read -r -d '' candidate; do
    if valid "$candidate"; then source="$candidate";break;fi
  done < <(find /etc/socialbird /var/backups -xdev -maxdepth 6 -type f -name firebase-service-account.json -print0 2>/dev/null || true)
  [[ -n "$source" ]] && echo "Found a matching previous Firebase service account in local configuration/backups."
fi
if [[ -z "$source" ]];then
  echo "FCM_CREDENTIAL_REQUIRED"
  echo "Existing Firebase project: $PROJECT"
  echo "Download a service account JSON for this project and transfer it privately to this VPS."
  echo "Run this same installer with the local JSON path. No new Firebase project is required."
  exit 3
fi
# Validate using OAuth and FCM validate_only before changing anything.
# No notification is sent; no token, private key or HTTP response body is printed.
echo "Checking Firebase OAuth and FCM HTTP v1 permission (validate_only; no message sent)"
node - "$source" "$PROJECT" <<'JS'
const fs=require('node:fs'),nodeCrypto=require('node:crypto');
const s=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),project=process.argv[3];
const b64=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
(async()=>{
 const now=Math.floor(Date.now()/1000);
 const unsigned=b64({alg:'RS256',typ:'JWT'})+'.'+b64({iss:s.client_email,scope:'https://www.googleapis.com/auth/firebase.messaging',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600});
 const assertion=unsigned+'.'+nodeCrypto.sign('RSA-SHA256',Buffer.from(unsigned),s.private_key).toString('base64url');
 const oauth=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}),signal:AbortSignal.timeout(20000),redirect:'error'});
 const data=await oauth.json().catch(()=>({}));
 if(!oauth.ok||!data.access_token)throw Error('OAuth rejected: HTTP '+oauth.status+' '+String(data.error||'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,40));
 const response=await fetch('https://fcm.googleapis.com/v1/projects/'+encodeURIComponent(project)+'/messages:send',{method:'POST',headers:{Authorization:'Bearer '+data.access_token,'Content-Type':'application/json'},body:JSON.stringify({validate_only:true,message:{topic:'socialbird-config-preflight',data:{type:'CONFIG_VALIDATION'},android:{priority:'NORMAL',ttl:'0s'}}}),signal:AbortSignal.timeout(20000),redirect:'error'});
 const result=await response.json().catch(()=>({}));
 if(!response.ok)throw Error('FCM rejected: HTTP '+response.status+' '+String(result.error?.status||'').replace(/[^A-Z_]/g,'').slice(0,40));
 console.log('FCM_OAUTH_VALIDATE_ONLY_OK');
})().catch(e=>{console.error('FCM preflight failed:',e.message);process.exit(1);});
JS
# Never put private credentials inside the source tree, dist, or git.
install -d -m 750 -o root -g socialbird /etc/socialbird
[[ ! -L "$TARGET" ]] || { echo "Refusing to overwrite a symlink at target" >&2;exit 2; }
backup=""
if [[ "$source" != "$TARGET" ]];then
 if [[ -f "$TARGET" ]];then
  backup=$(mktemp -d /var/backups/socialbird-fcm.XXXXXXXX)
  chmod 700 "$backup"
  install -m 600 -o root -g root "$TARGET" "$backup/firebase-service-account.json"
 fi
 tmp=$(mktemp /etc/socialbird/.firebase-service-account.XXXXXXXX)
 trap 'rm -f -- "$tmp"' EXIT
 install -m 640 -o root -g socialbird "$source" "$tmp"
 mv -fT "$tmp" "$TARGET"
else
 chown root:socialbird "$TARGET"
 chmod 640 "$TARGET"
fi
sudo -u socialbird test -r "$TARGET"
# Backend reads the file on each dispatch/status; no API restart or interrupted calls.
if ! curl -fsS --max-time 10 http://127.0.0.1:5000/native-push/status | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{try{const x=JSON.parse(s);if(x.configured!==true||x.projectId!==process.argv[1])process.exit(1);console.log(JSON.stringify({configured:x.configured,transport:x.transport,projectId:x.projectId}));}catch{process.exit(1);}})' "$PROJECT"; then
 echo "Firebase credential validated and installed, but running API status is not configured. Check its actual FCM_SERVICE_ACCOUNT_FILE and service permissions." >&2
 exit 4
fi
echo "GITUS_ANDROID_FCM_OK"
echo "No restart, no APK publication, no live notifications were sent."

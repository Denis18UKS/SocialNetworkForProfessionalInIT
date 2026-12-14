#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
APP=/opt/socialbird/current
APP_USER=socialbird
PM2_DIR=/var/lib/socialbird/.pm2
[[ $EUID -eq 0 ]] || { echo "Run on VPS as root"; exit 1; }
cd "$APP"
for c in node npm sudo curl flock rsync; do command -v "$c" >/dev/null || { echo "Missing $c"; exit 1; }; done
for f in backend/server.production.js backend/livekit-calls.cjs backend/native-fcm-push.js src/components/call/CallProvider.tsx src/App.tsx public/sw.js; do test -f "$f"; done
test -d dist; test -d node_modules
exec 9>/run/lock/socialbird-livekit-push.lock
flock -n 9 || { echo "LiveKit push update already running"; exit 1; }
run() { sudo -u "$APP_USER" "$@"; }
pm() { sudo -u "$APP_USER" -H env PM2_HOME="$PM2_DIR" node "$PM2_CLI" "$@"; }
echo "[preflight] Checking existing SocialBird PM2 daemon before modifying files"
if [[ ! -S "$PM2_DIR/rpc.sock" || ! -r "$PM2_DIR/pm2.pid" ]]; then echo "Existing PM2 daemon socket/PID not found in $PM2_DIR; no application files changed" >&2; exit 1; fi
pid=$(cat "$PM2_DIR/pm2.pid")
[[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null || { echo "Existing PM2 daemon is not running; no application files changed" >&2; exit 1; }
daemon_user=$(ps -p "$pid" -o user:64= | xargs)
[[ "$daemon_user" == "$APP_USER" ]] || { echo "Unexpected PM2 daemon owner: $daemon_user" >&2; exit 1; }
global_dir=$(sudo -u "$APP_USER" -H npm root -g 2>/dev/null || true)
root_pm2=$(command -v pm2 || true)
if [[ -n "$root_pm2" ]]; then root_pm2=$(readlink -f "$root_pm2" || true); fi
client=/var/lib/socialbird/.local/gitus-pm2-client
PM2_CLI=""
for candidate in "$client/node_modules/pm2/bin/pm2" "$global_dir/pm2/bin/pm2" /usr/local/lib/node_modules/pm2/bin/pm2 /usr/lib/node_modules/pm2/bin/pm2 /usr/share/nodejs/pm2/bin/pm2 "$root_pm2"; do
  [[ -n "$candidate" ]] && run test -r "$candidate" || continue
  PM2_CLI="$candidate"
  if pm describe socialbird-api >/dev/null 2>&1; then break; fi
  PM2_CLI=""
done
if [[ -z "$PM2_CLI" ]]; then
  daemon_title=$(ps -p "$pid" -o args=)
  if [[ "$daemon_title" =~ PM2[[:space:]]+v([0-9]+\.[0-9]+\.[0-9]+) ]]; then version="${BASH_REMATCH[1]}"; else echo "Cannot determine installed PM2 version; no application files changed" >&2; exit 1; fi
  echo "Installing private PM2 client $version for socialbird (existing daemon and global installation remain unchanged)"
  install -d -o "$APP_USER" -g "$APP_USER" -m 0750 "$client"
  sudo -u "$APP_USER" -H npm install --prefix "$client" --no-audit --no-fund --save-exact "pm2@$version"
  PM2_CLI="$client/node_modules/pm2/bin/pm2"
fi
pm describe socialbird-api >/dev/null || { echo "Cannot connect to existing socialbird-api; no application files changed" >&2; exit 1; }
echo "[preflight] PM2 client ready: $PM2_CLI"
echo "[1/5] Preparing official Web Push transport"
lib=/opt/socialbird-livekit/push
cfg=/etc/socialbird-livekit/push.json
install -d -m 755 "$lib"
if ! node -e "require('$lib/node_modules/web-push')" >/dev/null 2>&1; then
  npm install --prefix "$lib" --ignore-scripts --no-audit --no-fund --save-exact web-push@3.6.7
fi
if [[ ! -e "$cfg" ]]; then
 node - "$cfg" "$lib" <<'JS'
const fs=require('node:fs'),nodeCrypto=require('node:crypto'),web=require(process.argv[3]+'/node_modules/web-push');
const {publicKey,privateKey}=web.generateVAPIDKeys();
fs.writeFileSync(process.argv[2],JSON.stringify({publicKey,privateKey,actionSecret:nodeCrypto.randomBytes(48).toString('hex')})+'\n',{mode:0o640,flag:'wx'});
JS
fi
chown root:socialbird "$cfg"
chmod 640 "$cfg"
run test -r "$cfg"
run node - "$cfg" "$lib" <<'JS'
const fs=require('node:fs'),web=require(process.argv[3]+'/node_modules/web-push'),c=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
web.setVapidDetails('mailto:admin@socialbird.ru',c.publicKey,c.privateKey);
if(typeof c.actionSecret!=='string'||c.actionSecret.length<64)throw Error('Missing action signing key');
console.log('Web Push configuration: OK');
JS
echo "[2/5] Staging backend and browser integration"
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
stage=$(mktemp -d /opt/socialbird/.update-livekit-push.XXXXXXXX)
backup=$(mktemp -d /var/backups/socialbird-livekit-push.XXXXXXXX)
chmod 700 "$backup"
back=(backend/server.production.js backend/livekit-calls.cjs backend/native-fcm-push.js backend/livekit-push.cjs)
front=(src/components/call/CallProvider.tsx src/App.tsx src/components/LiveKitPushRegistration.tsx public/sw.js)
files=("${back[@]}" "${front[@]}")
for f in "${files[@]}";do if [[ -e "$f" ]];then mkdir -p "$backup/$(dirname "$f")";cp -a "$f" "$backup/$f";fi;done
activated=0;restarted=0
cleanup(){ local rc=$?;trap - EXIT;set +e;if ((rc!=0 && activated));then for f in "${files[@]}";do rm -f "$APP/$f";if [[ -f "$backup/$f" ]];then mkdir -p "$APP/$(dirname "$f")";cp -a "$backup/$f" "$APP/$f";fi;done;if [[ -d "$backup/dist" ]];then rm -rf "$APP/dist";mv "$backup/dist" "$APP/dist";fi;if ((restarted));then pm restart socialbird-api;fi;echo "LiveKit push update rolled back: $backup" >&2;fi;rm -rf "$stage";exit "$rc";}
trap cleanup EXIT
rsync -a --exclude /backend/ --exclude /node_modules/ --exclude /dist/ --exclude /.git/ --exclude /android-app/ --exclude /admin-desktop/ --exclude '/.update-*' --exclude '/.video-build.*' --exclude '/.livekit-*' --exclude '/.apps-build.*' "$APP/" "$stage/"
mkdir -p "$stage/backend" "$stage/deploy"
for f in backend/server.production.js backend/livekit-calls.cjs backend/native-fcm-push.js;do cp -a "$APP/$f" "$stage/$f";done
ln -s "$APP/node_modules" "$stage/node_modules"
if [[ -d "$APP/backend/node_modules" ]];then ln -s "$APP/backend/node_modules" "$stage/backend/node_modules";fi
for f in backend/livekit-push.cjs src/components/LiveKitPushRegistration.tsx deploy/apply-gitus-livekit-push.mjs deploy/test-gitus-livekit-push.cjs;do mkdir -p "$stage/$(dirname "$f")";run git show "$ref:$f" > "$stage/$f";done
chown -R socialbird:socialbird "$stage";chmod 755 "$stage"
run bash -c 'set -e;cd "$1";node deploy/apply-gitus-livekit-push.mjs;node deploy/test-gitus-livekit-push.cjs; npm run build' _ "$stage"
for f in "${back[@]}";do node --check "$stage/$f";done
node --check "$stage/public/sw.js"
test -s "$stage/dist/index.html";grep -Fq GITUS_LIVEKIT_PUSH_V1 "$stage/dist/sw.js"
grep -rlF '/livekit/push/public-key' "$stage/dist/assets" --include='*.js' >/dev/null
if [[ -d "$APP/dist/assets" ]];then cp -an "$APP/dist/assets/." "$stage/dist/assets/";fi
if [[ -d "$stage/dist/sounds/socialbird" ]];then find "$stage/dist/sounds" -type d -exec chmod 755 {} +;find "$stage/dist/sounds/socialbird" -type f -name '*.wav' -exec chmod 644 {} +;fi
chmod 755 "$stage/dist"
echo "[3/5] Checking active LiveKit calls before API restart"
node <<'JS'
const fs=require('node:fs'),{createRequire}=require('node:module');
const cfg=JSON.parse(fs.readFileSync('/etc/socialbird-livekit/credentials.json','utf8'));
const {RoomServiceClient}=createRequire('/opt/socialbird-livekit/sdk/package.json')('livekit-server-sdk');
(async()=>{const rooms=(await new RoomServiceClient(cfg.internalUrl,cfg.key,cfg.secret).listRooms()).filter(r=>r.name.startsWith('sb-'));if(rooms.length)throw Error('Active calls detected. Rerun after they finish.');console.log('No active call rooms.');})().catch(e=>{console.error(e.message);process.exit(1);});
JS
echo "[4/5] Activating and checking server routes"
activated=1
for f in "${files[@]}";do install -m 644 -o socialbird -g socialbird "$stage/$f" "$APP/$f";done
restarted=1
pm restart socialbird-api
ready=0
for attempt in {1..30};do if curl -fsS --max-time 3 http://127.0.0.1:5000/livekit/status | grep -q 'push-and-inbox';then ready=1;break;fi;sleep 1;done
[[ "$ready" == 1 ]]
curl -fsS --max-time 10 http://127.0.0.1:5000/livekit/push/public-key | grep -q '"publicKey"'
for route in /livekit/push/subscribe /livekit/push/native-decline;do code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "http://127.0.0.1:5000$route");[[ "$code" == 401 || "$code" == 403 ]];done
code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{"ticket":"invalid"}' http://127.0.0.1:5000/livekit/push/decline)
[[ "$code" == 403 ]]
mv "$APP/dist" "$backup/dist"
mv "$stage/dist" "$APP/dist"
curl -fsS --max-time 10 --resolve socialbird.ru:443:127.0.0.1 https://socialbird.ru/ >/dev/null
echo "[5/5] Checking FCM readiness"
curl -fsS --max-time 10 http://127.0.0.1:5000/native-push/status || true
echo
echo "GITUS_LIVEKIT_PUSH_OK: $ref"
echo "Backup: $backup"
echo "Web Push: grant notification permission and test with tab closed. Android: test with configured FCM APK."

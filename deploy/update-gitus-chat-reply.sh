#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
APP=/opt/socialbird/current
APP_USER=socialbird
PM2_DIR=/var/lib/socialbird/.pm2
[[ $EUID -eq 0 ]] || { echo "Run on VPS as root";exit 1; }
cd "$APP"
for c in sudo git node npm rsync curl tar flock;do command -v "$c" >/dev/null;done
test -d dist;test -d node_modules;test -f backend/server.production.js
exec 9>/run/lock/socialbird-livekit-push.lock
flock -n 9 || { echo "Another update is running";exit 1; }
run(){ sudo -u "$APP_USER" "$@"; }
pm(){ sudo -u "$APP_USER" -H env PM2_HOME="$PM2_DIR" node "$PM2_CLI" "$@"; }
test -S "$PM2_DIR/rpc.sock";test -r "$PM2_DIR/pm2.pid"
pid=$(cat "$PM2_DIR/pm2.pid")
[[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid"
[[ "$(ps -p "$pid" -o user:64= | xargs)" == "$APP_USER" ]]
global_dir=$(sudo -u "$APP_USER" -H npm root -g 2>/dev/null || true)
root_pm2=$(command -v pm2 || true)
if [[ -n "$root_pm2" ]];then root_pm2=$(readlink -f "$root_pm2" || true);fi
PM2_CLI=""
for candidate in /var/lib/socialbird/.local/gitus-pm2-client/node_modules/pm2/bin/pm2 "$global_dir/pm2/bin/pm2" /usr/local/lib/node_modules/pm2/bin/pm2 /usr/lib/node_modules/pm2/bin/pm2 /usr/share/nodejs/pm2/bin/pm2 "$root_pm2";do
 [[ -n "$candidate" ]] && run test -r "$candidate" || continue
 PM2_CLI="$candidate"
 if pm describe socialbird-api >/dev/null 2>&1;then break;fi
 PM2_CLI=""
done
[[ -n "$PM2_CLI" ]] || { echo "No compatible PM2 client; no changes made";exit 1; }
pm describe socialbird-api >/dev/null
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
stage=$(mktemp -d /opt/socialbird/.update-chat-reply.XXXXXXXX)
backup=$(mktemp -d /var/backups/socialbird-chat-reply.XXXXXXXX)
chmod 700 "$backup"
front=(public/sw.js public/manifest.webmanifest src/components/VoiceMessageBubble.tsx src/lib/chat-language.ts src/components/ChatVoiceMessage.tsx src/components/LiveKitPushRegistration.tsx src/lib/chat-menu-layout.mjs src/pages/Chats.tsx src/pages/GroupChats.tsx src/lib/stickers.ts src/components/ChatReply.tsx src/components/ChatMessageText.tsx src/lib/chat-emoji.mjs src/lib/chat-text.mjs public/emoji-attribution.txt src/components/ChatComposerInput.tsx src/components/ChatReceipts.tsx src/components/ChatActions.tsx src/components/SocialDialogHost.tsx src/lib/chat-actions.ts src/lib/dialogs.ts src/components/StickerBubble.tsx src/App.tsx src/components/GroupOwnerTools.tsx src/components/StrictUserProfileRoute.tsx src/components/VideoArchive.tsx src/components/ChatFolderTabs.tsx src/components/CPartyLinkControls.tsx src/components/CPartyGuestSettings.tsx src/pages/CinemaPartyRoom.tsx src/pages/CinemaParty.tsx src/pages/PlatformGuest.tsx src/pages/ChatFolders.tsx src/pages/Blacklist.tsx src/pages/Forum.tsx)
back=(backend/livekit-push.cjs backend/native-fcm-push.js backend/chat-language.cjs backend/transcribe-voice.py backend/server.production.js backend/stickers.js backend/chat-replies.cjs backend/chat-actions.cjs backend/platform-guests.cjs backend/guest-history.cjs)
if [[ -f backend/server.js ]];then back+=(backend/server.js);fi
files=("${front[@]}" "${back[@]}")
activated=0
restarted=0
emoji_activated=0
admin_activated=0
cleanup(){
 local rc=$?;trap - EXIT;set +e
 if ((rc!=0 && activated));then
  for f in "${files[@]}";do rm -f "$APP/$f";if [[ -f "$backup/$f" ]];then mkdir -p "$APP/$(dirname "$f")";cp -a "$backup/$f" "$APP/$f";fi;done
  if [[ -d "$backup/dist" ]];then rm -rf "$APP/dist";mv "$backup/dist" "$APP/dist";fi
  if ((emoji_activated));then rm -rf "$APP/public/emoji/twemoji";if [[ -d "$backup/twemoji" ]];then mkdir -p "$APP/public/emoji";mv "$backup/twemoji" "$APP/public/emoji/twemoji";fi;fi
  if ((admin_activated));then rm -rf "$APP/public/admin-console";if [[ -d "$backup/admin-console" ]];then mv "$backup/admin-console" "$APP/public/admin-console";fi;fi
  if ((restarted));then pm restart socialbird-api;fi
  echo "Rolled back: $backup" >&2
 fi
 rm -rf "$stage";exit "$rc"
}
trap cleanup EXIT
echo "[1/5] Stage current live sources, preserving other patches"
rsync -a --exclude /backend/ --exclude /node_modules/ --exclude /dist/ --exclude /.git/ --exclude /android-app/ --exclude /admin-desktop/ --exclude '/.update-*' --exclude '/.video-build.*' --exclude '/.livekit-*' --exclude '/.apps-build.*' "$APP/" "$stage/"
mkdir -p "$stage/backend" "$stage/deploy"
ln -s "$APP/node_modules" "$stage/node_modules"
for f in "${files[@]}";do if [[ -f "$APP/$f" ]];then mkdir -p "$backup/$(dirname "$f")" "$stage/$(dirname "$f")";cp -a "$APP/$f" "$backup/$f";cp -a "$APP/$f" "$stage/$f";fi;done
new=(backend/livekit-push.cjs src/components/VoiceMessageBubble.tsx deploy/apply-gitus-guest-ios-hotfix.mjs deploy/test-gitus-livekit-push.cjs deploy/test-gitus-guest-push.cjs backend/chat-language.cjs backend/transcribe-voice.py src/lib/chat-language.ts src/components/ChatVoiceMessage.tsx deploy/apply-gitus-chat-language.mjs deploy/test-gitus-chat-language.cjs deploy/apply-gitus-hidden-dialogs.mjs deploy/test-gitus-sticker-zero.mjs src/components/LiveKitPushRegistration.tsx deploy/install-gitus-expression-library.sh deploy/build-gitus-reaction-catalog.mjs deploy/apply-gitus-expression-library.mjs src/lib/chat-menu-layout.mjs deploy/apply-gitus-chat-compact.mjs deploy/test-gitus-chat-compact.mjs src/components/ChatReply.tsx src/components/ChatMessageText.tsx src/lib/chat-emoji.mjs src/lib/chat-text.mjs backend/chat-replies.cjs public/emoji-attribution.txt deploy/apply-gitus-chat-reply.mjs deploy/test-gitus-chat-reply.mjs deploy/install-chat-emoji-assets.sh deploy/apply-gitus-chat-layout.mjs deploy/apply-gitus-chat-receipts.mjs deploy/apply-gitus-chat-actions-ui.mjs src/components/ChatComposerInput.tsx src/components/ChatReceipts.tsx src/components/ChatActions.tsx src/components/SocialDialogHost.tsx src/lib/chat-actions.ts src/lib/dialogs.ts backend/chat-actions.cjs deploy/apply-gitus-chat-dialog-host.mjs deploy/test-gitus-chat-actions.cjs deploy/apply-gitus-social-dialogs.mjs backend/guest-history.cjs deploy/apply-gitus-guest-history.mjs deploy/test-gitus-guest-history.cjs deploy/apply-gitus-cparty-sound.mjs)
for f in "${new[@]}";do mkdir -p "$stage/$(dirname "$f")";run git show "$ref:$f" > "$stage/$f";done
run git archive "$ref" admin-desktop deploy/build-gitus-admin-console.mjs deploy/apply-cinema-format-normalization-v1.mjs deploy/apply-cinema-existing-normalize-v1.mjs deploy/apply-cinema-desktop-format-v1.mjs | tar -xf - -C "$stage"
test -f "$APP/backend/livekit-calls.cjs";test -f "$APP/backend/native-fcm-push.js";test -f "$APP/backend/platform-guests.cjs";test -f "$APP/public/manifest.webmanifest"
cp -a "$APP/backend/livekit-calls.cjs" "$stage/backend/livekit-calls.cjs"
if [[ -d "$APP/backend/node_modules" ]];then ln -s "$APP/backend/node_modules" "$stage/backend/node_modules";fi
grep -Fq GITUS_LIVEKIT_PUSH_V1 "$stage/backend/server.production.js";grep -Fq GITUS_PLATFORM_GUEST_CALLS_V1 "$stage/backend/livekit-calls.cjs"
chown -R "$APP_USER:$APP_USER" "$stage";chmod 755 "$stage"
echo "[2/5] Apply patch and build frontend"
run bash -c 'set -e;cd "$1";node deploy/apply-gitus-chat-reply.mjs;node deploy/apply-gitus-chat-layout.mjs;node deploy/apply-gitus-chat-receipts.mjs;node deploy/apply-gitus-chat-actions-ui.mjs;node deploy/apply-gitus-chat-compact.mjs;node deploy/apply-gitus-expression-library.mjs;node deploy/test-gitus-sticker-zero.mjs;node deploy/test-gitus-chat-compact.mjs;node deploy/apply-gitus-chat-dialog-host.mjs;node deploy/apply-gitus-social-dialogs.mjs;node deploy/apply-gitus-cparty-sound.mjs;node deploy/apply-gitus-guest-history.mjs;node deploy/apply-gitus-hidden-dialogs.mjs;node deploy/apply-gitus-chat-language.mjs;node deploy/apply-gitus-guest-ios-hotfix.mjs;node deploy/test-gitus-chat-language.cjs;node deploy/test-gitus-livekit-push.cjs;node deploy/test-gitus-guest-push.cjs;node deploy/test-gitus-guest-history.cjs;node deploy/apply-cinema-desktop-format-v1.mjs;node deploy/build-gitus-admin-console.mjs;node deploy/test-gitus-chat-reply.mjs;node deploy/test-gitus-chat-actions.cjs;bash deploy/install-chat-emoji-assets.sh; bash deploy/install-gitus-expression-library.sh; npm run build' _ "$stage"
for f in "${back[@]}";do if [[ "$f" == *.py ]];then python3 -m py_compile "$stage/$f";else node --check "$stage/$f";fi;done
node --check "$stage/public/sw.js"
grep -Fq "guest-removed" "$stage/dist/admin-console/browser-bridge.js";test -s "$stage/dist/admin-console/dialogs.js";test -s "$stage/dist/admin-console/guests.js";grep -Fq "getGuestHistory" "$stage/dist/admin-console/guests.js";test -s "$stage/dist/index.html";test -s "$stage/dist/emoji/twemoji/1f602.svg"
# Preserve previously deployed APK and older hashed assets.
if [[ -d "$APP/dist/assets" ]];then cp -an "$APP/dist/assets/." "$stage/dist/assets/";fi
if [[ -d "$APP/dist/downloads" ]];then mkdir -p "$stage/dist/downloads";cp -an "$APP/dist/downloads/." "$stage/dist/downloads/";fi
echo "[3/5] Confirm there are no active LiveKit calls before API restart"
if [[ -r /etc/socialbird-livekit/credentials.json ]];then
 node <<'JS'
const fs=require('node:fs'),{createRequire}=require('node:module');
const cfg=JSON.parse(fs.readFileSync('/etc/socialbird-livekit/credentials.json','utf8'));
const {RoomServiceClient}=createRequire('/opt/socialbird-livekit/sdk/package.json')('livekit-server-sdk');
(async()=>{const rooms=(await new RoomServiceClient(cfg.internalUrl,cfg.key,cfg.secret).listRooms()).filter(r=>r.name.startsWith('sb-'));if(rooms.length)throw Error('Active calls detected. Rerun after they finish.');console.log('No active call rooms.');})().catch(e=>{console.error(e.message);process.exit(1);});
JS
fi
echo "[4/5] Activate backend and frontend with rollback"
activated=1
for f in "${files[@]}";do install -D -m 644 -o "$APP_USER" -g "$APP_USER" "$stage/$f" "$APP/$f";done
install -d -o "$APP_USER" -g "$APP_USER" -m 755 "$APP/public/emoji"
if [[ -d "$APP/public/emoji/twemoji" ]];then mv "$APP/public/emoji/twemoji" "$backup/twemoji";fi
emoji_activated=1
mv "$stage/public/emoji/twemoji" "$APP/public/emoji/twemoji"
if [[ -d "$APP/public/admin-console" ]];then mv "$APP/public/admin-console" "$backup/admin-console";fi
admin_activated=1
mv "$stage/public/admin-console" "$APP/public/admin-console"
restarted=1
pm restart socialbird-api
ready=0
for attempt in {1..30};do if curl -fsS --max-time 3 http://127.0.0.1:5000/native-push/status >/dev/null 2>&1;then ready=1;break;fi;sleep 1;done
[[ "$ready" == 1 ]]
# Check the existing auth boundary before serving new UI.
for route in /livekit/push/subscribe /livekit/push/native-decline;do code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "http://127.0.0.1:5000$route");[[ "$code" == 401 || "$code" == 403 ]];done
curl -fsS --max-time 10 http://127.0.0.1:5000/livekit/push/public-key | grep -q publicKey
for route in /messages/1 /group-chats/1/messages /admin/desktop/guest-history /admin/desktop/guest-removed;do code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "http://127.0.0.1:5000$route");[[ "$code" == 401 || "$code" == 403 ]];done
code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:5000/admin/desktop/guest-accounts/1/remove)
[[ "$code" == 401 || "$code" == 403 ]]
mv "$APP/dist" "$backup/dist"
mv "$stage/dist" "$APP/dist"
echo "[5/5] Verify website and emoji static asset"
curl -fsS --max-time 15 --resolve socialbird.ru:443:127.0.0.1 https://socialbird.ru/emoji/twemoji/1f602.svg -o "$stage/served.svg"
cmp "$APP/dist/emoji/twemoji/1f602.svg" "$stage/served.svg"
curl -fsS --max-time 15 --resolve socialbird.ru:443:127.0.0.1 https://socialbird.ru/ >/dev/null
echo "GITUS_CHAT_UPGRADE_OK: $ref"
echo "Backup: $backup"
echo "Authenticated smoke test: reply to text, emoji, sticker and file in both chat types; reload and click the quote."

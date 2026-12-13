#!/usr/bin/env bash
set -Eeuo pipefail
APP=/opt/socialbird/current
APP_USER=socialbird
PM2_DIR=/var/lib/socialbird/.pm2
[[ $EUID -eq 0 ]] || { echo "Run as root"; exit 1; }
cd "$APP"
for f in backend/cinema-cloud.cjs backend/video-store.cjs backend/socialbird-final-platform.js src/pages/CinemaParty.tsx src/components/ChatHistorySearch.tsx; do test -f "$f" || { echo "Missing $f"; exit 1; }; done
grep -Fq "cinema-cloud.cjs" backend/socialbird-final-platform.js
grep -Fq "registerSocialBirdFinalPlatform" backend/server.production.js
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
backup="/var/backups/socialbird/gitus-$(date +%Y%m%d-%H%M%S)"
install -d -m 0700 "$backup"
new=(backend/video-archive.cjs src/components/VideoArchive.tsx src/lib/archive-upload.ts src/lib/archive-queue.ts src/components/GlobalArchiveUploads.tsx deploy/apply-gitus-archive.mjs deploy/apply-gitus-background-uploads.mjs src/lib/archive-share.ts src/pages/SharedVideoArchive.tsx src/components/ArchiveTimestampShare.tsx backend/archive-shared-tree.cjs deploy/apply-gitus-archive-sharing.mjs deploy/apply-gitus-archive-timestamps.mjs src/components/ArchiveFolderPicker.tsx deploy/apply-gitus-folder-search.mjs deploy/apply-gitus-archive-click-player.mjs)
touched=("${new[@]}" backend/socialbird-final-platform.js src/pages/CinemaParty.tsx src/components/ChatHistorySearch.tsx src/App.tsx src/pages/Login.tsx)
for f in "${touched[@]}"; do if [[ -e "$f" ]]; then mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; fi; done
if [[ -d dist ]]; then cp -a dist "$backup/dist"; fi
restart=0
rollback(){ local code=$?; trap - ERR; set +e; echo "GITUS failed, restoring previous files"; cd "$APP"; for f in "${touched[@]}"; do rm -f "$f"; if [[ -e "$backup/$f" ]]; then cp -a "$backup/$f" "$f"; fi; done; if [[ -d "$backup/dist" ]]; then rm -rf dist; cp -a "$backup/dist" dist; fi; if [[ "$restart" == 1 ]]; then pm restart socialbird-api; fi; echo "Backup: $backup"; exit "$code"; }
trap rollback ERR
run git fetch origin +GITUS:refs/remotes/origin/GITUS
commit=$(run git rev-parse refs/remotes/origin/GITUS)
for f in "${new[@]}"; do run bash -c 'git show "$1:$2" > "$2.tmp" && mv "$2.tmp" "$2"' _ "$commit" "$f"; done
node --check backend/video-archive.cjs
node --check deploy/apply-gitus-archive.mjs
run node deploy/apply-gitus-archive.mjs
run node deploy/apply-gitus-background-uploads.mjs
run node deploy/apply-gitus-archive-sharing.mjs
run node deploy/apply-gitus-folder-search.mjs
run node deploy/apply-gitus-archive-timestamps.mjs
run node deploy/apply-gitus-archive-click-player.mjs
node --check backend/socialbird-final-platform.js
grep -Fq GITUS_ARCHIVE_V1 backend/socialbird-final-platform.js
grep -Fq GITUS_ARCHIVE_V1 src/pages/CinemaParty.tsx
grep -Eq 'GITUS_CUSTOM_SENDER_V2|GITUS_CHAT_FILTERS_V3' src/components/ChatHistorySearch.tsx
run npm run build
test -s dist/index.html
restart=1
pm restart socialbird-api
healthy=0
for attempt in {1..30}; do if curl -fsS http://127.0.0.1:5000/native-push/status >/dev/null 2>&1; then healthy=1; break; fi; sleep 1; done
[[ "$healthy" == 1 ]]
code=$(curl -sS -o /dev/null -w "%{http_code}" http://127.0.0.1:5000/cinema/archive)
[[ "$code" == 401 || "$code" == 403 ]]
code=$(curl -sS -o /dev/null -w "%{http_code}" https://api.socialbird.ru/cinema/archive)
[[ "$code" == 401 || "$code" == 403 ]]
pm save
trap - ERR
echo "GITUS deployed: $commit"
echo "Backup: $backup"
echo "Verify in an authenticated browser: create a folder, upload a small video, move, play, test sharing and chat sender filter."

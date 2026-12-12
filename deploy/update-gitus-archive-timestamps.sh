#!/usr/bin/env bash
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root"; exit 1; }
APP=/opt/socialbird/current
APP_USER=socialbird
PM2_DIR=/var/lib/socialbird/.pm2
cd "$APP"
echo "[1/5] Checking installed archive and PM2"
test -f backend/video-archive.cjs
test -f src/components/VideoArchive.tsx
grep -Fq GITUS_ARCHIVE_V1 src/pages/CinemaParty.tsx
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
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
new=(backend/archive-shared-tree.cjs src/lib/archive-share.ts src/pages/SharedVideoArchive.tsx src/components/ArchiveTimestampShare.tsx deploy/apply-gitus-archive-sharing.mjs deploy/apply-gitus-archive-timestamps.mjs)
touched=("${new[@]}" backend/video-archive.cjs src/components/VideoArchive.tsx src/App.tsx src/pages/Login.tsx)
backup=$(mktemp -d /var/backups/socialbird-archive-timestamps.XXXXXXXX)
for f in "${touched[@]}"; do if [[ -e "$f" ]]; then mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; fi; done
if [[ -d dist ]]; then cp -a dist "$backup/dist"; fi
restart=0
rollback(){ local rc=$?; trap - ERR; set +e; for f in "${touched[@]}"; do rm -f "$f"; if [[ -e "$backup/$f" ]]; then cp -a "$backup/$f" "$f"; fi; done; if [[ -d "$backup/dist" ]]; then rm -rf dist; cp -a "$backup/dist" dist; fi; if [[ "$restart" == 1 ]]; then pm restart socialbird-api; fi; echo "Timestamp/guest folder update failed. Restored: $backup" >&2; exit "$rc"; }
trap rollback ERR
echo "[2/5] Installing guest folders and timestamp sharing"
for f in "${new[@]}"; do run bash -c 'git show "$1:$2" > "$2.tmp" && mv "$2.tmp" "$2"' _ "$ref" "$f"; done
node --check backend/archive-shared-tree.cjs
node --check deploy/apply-gitus-archive-sharing.mjs
node --check deploy/apply-gitus-archive-timestamps.mjs
run node deploy/apply-gitus-archive-sharing.mjs
run node deploy/apply-gitus-archive-timestamps.mjs
node --check backend/video-archive.cjs
grep -Fq GITUS_GUEST_FOLDERS_V1 backend/video-archive.cjs
grep -Fq GITUS_ARCHIVE_TIMESTAMP_V1 src/components/VideoArchive.tsx
grep -Fq GITUS_ARCHIVE_SHARE_V1 src/App.tsx
echo "[3/5] Building frontend"
run npm run build
test -s dist/index.html
grep -rlF 'Поделиться с таймкодом' dist/assets --include='*.js' >/dev/null
echo "[4/5] Restarting SocialBird API only"
restart=1
pm restart socialbird-api
healthy=0
for attempt in {1..30}; do if curl -fsS http://127.0.0.1:5000/native-push/status >/dev/null 2>&1; then healthy=1; break; fi; sleep 1; done
[[ "$healthy" == 1 ]]
echo "[5/5] Verifying protected routes"
code=$(curl -sS -o /dev/null -w "%{http_code}" http://127.0.0.1:5000/cinema/archive)
[[ "$code" == 401 || "$code" == 403 ]]
code=$(curl -sS -o /dev/null -w "%{http_code}" "http://127.0.0.1:5000/cinema/archive/shared/video/00000000-0000-0000-0000-000000000000?format=json")
[[ "$code" == 404 ]]
trap - ERR
echo "GITUS_ARCHIVE_TIMESTAMPS_OK: $ref"
echo "Backup: $backup"
echo "No database migrations, no S3 writes, no LiveKit restart. Refresh the browser."

#!/usr/bin/env bash
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root"; exit 1; }
APP=/opt/socialbird/current
APP_USER=socialbird
PM2_DIR=/var/lib/socialbird/.pm2
cd "$APP"
echo "[1/5] Checking active API and required sources"
for f in backend/socialbird-final-platform.js backend/cinema-stream.js src/pages/CinemaParty.tsx src/pages/CinemaPartyRoom.tsx src/pages/Login.tsx; do test -f "$f"; done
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
new=(backend/cparty-guests.cjs src/components/CPartyGuestSettings.tsx src/pages/CPartyGuestEntry.tsx src/lib/cparty-guest-return.ts deploy/apply-gitus-cparty-guests.mjs)
touched=("${new[@]}" backend/socialbird-final-platform.js backend/cinema-stream.js src/pages/CinemaParty.tsx src/pages/CinemaPartyRoom.tsx src/pages/Login.tsx)
backup=$(mktemp -d /var/backups/socialbird-cparty-guests.XXXXXXXX)
for f in "${touched[@]}"; do if [[ -e "$f" ]]; then mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; fi; done
if [[ -d dist ]]; then cp -a dist "$backup/dist"; fi
restart=0
rollback(){ local rc=$?; trap - ERR; set +e; for f in "${touched[@]}"; do rm -f "$f"; if [[ -e "$backup/$f" ]]; then cp -a "$backup/$f" "$f"; fi; done; if [[ -d "$backup/dist" ]]; then rm -rf dist; cp -a "$backup/dist" dist; fi; if [[ "$restart" == 1 ]]; then pm restart socialbird-api; fi; echo "Guest room update failed. Restored source/build: $backup" >&2; exit "$rc"; }
trap rollback ERR
echo "[2/5] Applying guest room update"
for f in "${new[@]}"; do run bash -c 'git show "$1:$2" > "$2.tmp" && mv "$2.tmp" "$2"' _ "$ref" "$f"; done
node --check backend/cparty-guests.cjs
node --check deploy/apply-gitus-cparty-guests.mjs
run node deploy/apply-gitus-cparty-guests.mjs
node --check backend/socialbird-final-platform.js
node --check backend/cinema-stream.js
grep -Fq GITUS_CPARTY_GUESTS_V1 backend/socialbird-final-platform.js
grep -Fq GITUS_CPARTY_STREAM_GATE_V1 backend/cinema-stream.js
grep -Fq GITUS_CPARTY_GUEST_ROOM_V1 src/pages/CinemaPartyRoom.tsx
echo "[3/5] Building frontend"
run npm run build
test -s dist/index.html
grep -rlF 'Разрешить гостевой доступ' dist/assets --include='*.js' >/dev/null
if grep -rlF 'Голосовой чат C-Party' dist/assets --include='*.js' >/dev/null; then echo 'Legacy C-Party voice UI remains in bundle' >&2; false; fi
echo "[4/5] Restarting SocialBird API"
restart=1
pm restart socialbird-api
healthy=0
for attempt in {1..30}; do if curl -fsS http://127.0.0.1:5000/native-push/status >/dev/null 2>&1; then healthy=1; break; fi; sleep 1; done
[[ "$healthy" == 1 ]]
echo "[5/5] Initializing guest tables and checking access"
code=$(curl -sS -o /dev/null -w "%{http_code}" http://127.0.0.1:5000/cinema/rooms/0/guest-info)
[[ "$code" == 404 ]]
code=$(curl -sS -o /dev/null -w "%{http_code}" -X POST http://127.0.0.1:5000/cinema/rooms/0/guest-join -H "Content-Type: application/json" -d '{}')
[[ "$code" == 404 ]]
code=$(curl -sS -o /dev/null -w "%{http_code}" http://127.0.0.1:5000/cinema/rooms/0/guest-settings)
[[ "$code" == 401 || "$code" == 403 ]]
trap - ERR
echo "GITUS_CPARTY_GUESTS_OK: $ref"
echo "GITUS_CPARTY_NO_VOICE_OK: $ref"
echo "Backup: $backup"
echo "Existing media and room data preserved. Guest tables created if missing. Refresh active clients."

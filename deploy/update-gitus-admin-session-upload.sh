#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
APP=/opt/socialbird/current
APP_USER=socialbird
PM2_DIR=/var/lib/socialbird/.pm2
[[ $EUID -eq 0 ]] || { echo "Run on VPS as root"; exit 1; }
cd "$APP"
for c in node npm sudo curl flock rsync; do command -v "$c" >/dev/null || { echo "Missing $c"; exit 1; }; done
for f in backend/admin-desktop.js backend/admin-cinema-library.js public/admin-console/index.html dist/admin-console/index.html; do test -f "$f"; done
test -d dist; test -d node_modules
exec 9>/run/lock/socialbird-admin-session-upload.lock
flock -n 9 || { echo "Admin session upload update already running"; exit 1; }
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
echo "[1/5] Fetching admin session and video upload update"
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
stage=$(mktemp -d /opt/socialbird/.update-admin-session-upload.XXXXXXXX)
backup=$(mktemp -d /var/backups/socialbird-admin-session-upload.XXXXXXXX)
chmod 700 "$backup"
files=(backend/admin-desktop.js backend/admin-cinema-library.js public/admin-console dist/admin-console)
for f in "${files[@]}"; do test -e "$f"; mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; done
activated=0; restarted=0
cleanup(){ local rc=$?; trap - EXIT; set +e; if ((rc!=0 && activated)); then for f in "${files[@]}"; do rm -rf -- "$APP/$f"; cp -a "$backup/$f" "$APP/$f"; done; if ((restarted)); then pm restart socialbird-api; fi; echo "Restored $backup" >&2; fi; rm -rf -- "$stage"; exit "$rc"; }
trap cleanup EXIT
echo "[2/5] Staging narrow backend patch and rebuilding web admin static assets"
mkdir -p "$stage/backend" "$stage/deploy"
for f in backend/admin-desktop.js backend/admin-cinema-library.js; do cp -a "$APP/$f" "$stage/$f"; done
sources=(deploy/apply-gitus-admin-session-upload.mjs admin-desktop/main.cjs admin-desktop/preload.cjs admin-desktop/renderer/app.js admin-desktop/renderer/export.js admin-desktop/renderer/launcher.js admin-desktop/renderer/select.js admin-desktop/renderer/guests.js admin-desktop/renderer/cinema.js admin-desktop/renderer/styles.css admin-desktop/renderer/cinema.css admin-desktop/renderer/index.html admin-desktop/renderer/cinema.html admin-desktop/web/browser-bridge.js deploy/apply-cinema-format-normalization-v1.mjs deploy/apply-cinema-existing-normalize-v1.mjs deploy/apply-cinema-desktop-format-v1.mjs deploy/build-gitus-admin-console.mjs)
for f in "${sources[@]}"; do mkdir -p "$stage/$(dirname "$f")"; run git show "$ref:$f" > "$stage/$f"; done
chown -R socialbird:socialbird "$stage"
chmod 755 "$stage"
run bash -c 'set -e; cd "$1"; node deploy/apply-gitus-admin-session-upload.mjs; node deploy/apply-cinema-desktop-format-v1.mjs; node deploy/build-gitus-admin-console.mjs' _ "$stage"
echo "[3/5] Checking backend and generated browser assets"
for f in "$stage"/backend/*.js "$stage"/public/admin-console/*.js; do node --check "$f"; done
grep -Fq GITUS_ADMIN_SESSION_V2 "$stage/backend/admin-desktop.js"
grep -Fq GITUS_ADMIN_UPLOAD_V2 "$stage/backend/admin-cinema-library.js"
grep -Fq restoreSession "$stage/public/admin-console/browser-bridge.js"
grep -Fq GITUS_ADMIN_SESSION_RESTORE_V2 "$stage/public/admin-console/app.js"
grep -Fq speedBytesPerSecond "$stage/public/admin-console/cinema.js"
echo "[4/5] Activating backend, restarting API and checking protected routes"
activated=1
for f in backend/admin-desktop.js backend/admin-cinema-library.js; do install -m 644 -o socialbird -g socialbird "$stage/$f" "$APP/$f"; done
restarted=1; pm restart socialbird-api
healthy=0; for attempt in {1..30}; do if curl -fsS --max-time 3 http://127.0.0.1:5000/native-push/status >/dev/null 2>&1; then healthy=1; break; fi; sleep 1; done; [[ "$healthy" == 1 ]]
for route in /admin/desktop/session /admin/desktop/cinema/uploads/00000000-0000-0000-0000-000000000000; do code=$(curl -sS --max-time 10 -o /dev/null -w "%{http_code}" "http://127.0.0.1:5000$route"); [[ "$code" == 401 || "$code" == 403 ]] || { echo "$route returned $code" >&2; exit 1; }; done
echo "[5/5] Installing admin web assets without rebuilding other pages"
for dest in public/admin-console dist/admin-console; do rm -rf "$APP/$dest"; cp -a "$stage/public/admin-console" "$APP/$dest"; find "$APP/$dest" -type d -exec chmod 755 {} +; find "$APP/$dest" -type f -exec chmod 644 {} +; done
curl -fsS --max-time 10 --resolve socialbird.ru:443:127.0.0.1 https://socialbird.ru/admin-console/browser-bridge.js -o "$stage/served-bridge.js"
grep -Fq GITUS_ADMIN_UPLOAD_V2 "$stage/served-bridge.js"
echo "GITUS_ADMIN_SESSION_UPLOAD_OK: $ref"
echo "Backup: $backup"
echo "Admin session: 12h. Existing videos and chunks preserved. Browser resume requires selecting the same file. No S3 changes."

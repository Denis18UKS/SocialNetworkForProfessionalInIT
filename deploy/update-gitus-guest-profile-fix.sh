#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
APP=/opt/socialbird/current
APP_USER=socialbird
PM2_DIR=/var/lib/socialbird/.pm2
[[ $EUID -eq 0 ]] || { echo "Run on VPS as root"; exit 1; }
cd "$APP"
for c in node npm sudo curl flock rsync; do command -v "$c" >/dev/null || { echo "Missing $c"; exit 1; }; done
for f in backend/server.production.js src/pages/MyProfile.tsx src/pages/UsersProfiles.tsx; do test -f "$f"; done
test -d dist; test -d node_modules
exec 9>/run/lock/socialbird-guest-profile-fix.lock
flock -n 9 || { echo "Repository visibility update already running"; exit 1; }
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
echo "[1/5] Fetching guest profile fixes"
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
stage=$(mktemp -d /opt/socialbird/.update-guest-profile.XXXXXXXX)
backup=$(mktemp -d /var/backups/socialbird-guest-profile.XXXXXXXX)
chmod 700 "$backup"
files=(backend/server.production.js backend/platform-guests.cjs src/pages/MyProfile.tsx src/pages/UsersProfiles.tsx src/pages/EditProfile.tsx src/pages/PlatformGuest.tsx)
for f in "${files[@]}"; do test -f "$f"; mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; done
activated=0; dist_moved=0; restarted=0
cleanup(){ local rc=$?; trap - EXIT; set +e; if ((rc!=0 && activated)); then for f in "${files[@]}"; do cp -a "$backup/$f" "$APP/$f"; done; if ((dist_moved)); then rm -rf "$APP/dist"; mv "$backup/dist" "$APP/dist"; fi; if ((restarted)); then pm restart socialbird-api; fi; echo "Restored $backup (database identity changes, if any, are not reverted)" >&2; fi; rm -rf "$stage"; exit "$rc"; }
trap cleanup EXIT
echo "[2/5] Staging narrow patch"
rsync -a --exclude /backend/ --exclude /node_modules/ --exclude /dist/ --exclude /.git/ --exclude /android-app/ --exclude /admin-desktop/ "$APP/" "$stage/"
mkdir -p "$stage/backend" "$stage/deploy"
cp -a "$APP/backend/server.production.js" "$stage/backend/server.production.js"
run git show "$ref:backend/platform-guests.cjs" > "$stage/backend/platform-guests.cjs"
run git show "$ref:deploy/apply-gitus-guest-profile-fix.mjs" > "$stage/deploy/apply-gitus-guest-profile-fix.mjs"
ln -s "$APP/node_modules" "$stage/node_modules"
chown -R socialbird:socialbird "$stage"
chmod 755 "$stage"
run bash -c 'cd "$1" && node deploy/apply-gitus-guest-profile-fix.mjs' _ "$stage"
node --check "$stage/backend/server.production.js"
node --check "$stage/backend/platform-guests.cjs"
echo "[3/5] Building frontend"
run bash -c 'cd "$1" && npm run build' _ "$stage"
test -s "$stage/dist/index.html"
if [[ -d "$APP/dist/assets" ]]; then cp -an "$APP/dist/assets/." "$stage/dist/assets/"; fi
chmod 755 "$stage/dist"
if [[ -d "$stage/dist/sounds/socialbird" ]]; then find "$stage/dist/sounds" -type d -exec chmod 755 {} +; find "$stage/dist/sounds/socialbird" -type f -name "*.wav" -exec chmod 644 {} +; fi
echo "[4/5] Activating guest profile fixes"
activated=1
for f in "${files[@]}"; do install -m 644 -o socialbird -g socialbird "$stage/$f" "$APP/$f"; done
mv "$APP/dist" "$backup/dist"; dist_moved=1; mv "$stage/dist" "$APP/dist"
restarted=1; pm restart socialbird-api
healthy=0; for attempt in {1..30}; do if curl -fsS --max-time 3 http://127.0.0.1:5000/native-push/status >/dev/null 2>&1; then healthy=1; break; fi; sleep 1; done; [[ "$healthy" == 1 ]]
echo "[5/5] Checking guest API"
code=$(curl -sS --max-time 10 -o /dev/null -w "%{http_code}" http://127.0.0.1:5000/guest/me)
[[ "$code" == 401 || "$code" == 403 ]]
echo "GITUS_GUEST_PROFILE_FIX_OK: $ref"
echo "Backup: $backup"

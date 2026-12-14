#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
APP=/opt/socialbird/current
APP_USER=socialbird
PM2_DIR=/var/lib/socialbird/.pm2
[[ $EUID -eq 0 ]] || { echo "Run on VPS as root"; exit 1; }
cd "$APP"
for c in node npm sudo curl flock rsync; do command -v "$c" >/dev/null || { echo "Missing $c"; exit 1; }; done
for f in backend/server.production.js backend/livekit-calls.cjs backend/cparty-guests.cjs src/pages/MyProfile.tsx src/pages/UsersProfiles.tsx src/pages/Login.tsx src/App.tsx src/components/AppSidebar.tsx src/pages/AuthContext.tsx; do test -f "$f" || { echo "Missing prerequisite $f; no changes made" >&2; exit 1; }; done
test -d dist; test -d node_modules
exec 9>/run/lock/socialbird-platform-guests.lock
flock -n 9 || { echo "Guest access update already running"; exit 1; }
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
echo "[1/6] Fetching platform guest update"
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
stage=$(mktemp -d /opt/socialbird/.update-platform-guests.XXXXXXXX)
backup=$(mktemp -d /var/backups/socialbird-platform-guests.XXXXXXXX)
chmod 700 "$backup"
files=(backend/server.production.js backend/platform-guests.cjs backend/repository-visibility.cjs backend/livekit-calls.cjs backend/cparty-guests.cjs src/pages/MyProfile.tsx src/pages/UsersProfiles.tsx src/pages/Login.tsx src/pages/PlatformGuest.tsx src/pages/AuthContext.tsx src/pages/admin/AdminConsole.tsx src/pages/admin/AdminUsers.tsx src/pages/admin/Moderation.tsx src/App.tsx src/components/AppSidebar.tsx public/admin-console)
for f in "${files[@]}"; do if [[ -e "$f" ]]; then mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; fi; done
activated=0; dist_moved=0; restarted=0
cleanup(){ local rc=$?; trap - EXIT; set +e; if ((rc!=0 && activated)); then for f in "${files[@]}"; do rm -rf -- "$APP/$f"; if [[ -e "$backup/$f" ]]; then mkdir -p "$APP/$(dirname "$f")"; cp -a "$backup/$f" "$APP/$f"; fi; done; if ((dist_moved)); then rm -rf "$APP/dist"; mv "$backup/dist" "$APP/dist"; fi; if ((restarted)); then pm restart socialbird-api; fi; echo "Guest update failed; restored source/build: $backup" >&2; fi; rm -rf "$stage"; exit "$rc"; }
trap cleanup EXIT
echo "[2/6] Staging narrow server and frontend patches"
rsync -a --exclude /backend/ --exclude /node_modules/ --exclude /dist/ --exclude /.git/ --exclude /android-app/ --exclude /admin-desktop/ --exclude "/.update-*" --exclude "/.video-build.*" --exclude "/.apps-build.*" --exclude "/.livekit-*" "$APP/" "$stage/"
mkdir -p "$stage/backend" "$stage/deploy"
for f in backend/server.production.js backend/livekit-calls.cjs backend/cparty-guests.cjs; do cp -a "$APP/$f" "$stage/$f"; done
sources=(backend/platform-guests.cjs backend/repository-visibility.cjs src/pages/PlatformGuest.tsx deploy/apply-gitus-repo-visibility.mjs deploy/apply-gitus-platform-guests.mjs deploy/apply-gitus-admin-console.mjs deploy/build-gitus-admin-console.mjs deploy/apply-cinema-format-normalization-v1.mjs deploy/apply-cinema-existing-normalize-v1.mjs deploy/apply-cinema-desktop-format-v1.mjs admin-desktop/main.cjs admin-desktop/preload.cjs admin-desktop/renderer/app.js admin-desktop/renderer/export.js admin-desktop/renderer/launcher.js admin-desktop/renderer/select.js admin-desktop/renderer/guests.js admin-desktop/renderer/cinema.js admin-desktop/renderer/styles.css admin-desktop/renderer/cinema.css admin-desktop/renderer/index.html admin-desktop/renderer/cinema.html admin-desktop/web/browser-bridge.js)
for f in "${sources[@]}"; do mkdir -p "$stage/$(dirname "$f")"; run git show "$ref:$f" > "$stage/$f"; done
ln -s "$APP/node_modules" "$stage/node_modules"
chown -R socialbird:socialbird "$stage"
chmod 755 "$stage"
run bash -c 'set -e; cd "$1"; node deploy/apply-gitus-repo-visibility.mjs; node deploy/apply-gitus-platform-guests.mjs; node deploy/apply-cinema-desktop-format-v1.mjs; node deploy/build-gitus-admin-console.mjs; node deploy/apply-gitus-admin-console.mjs' _ "$stage"
for f in "$stage"/backend/*.js "$stage"/backend/*.cjs "$stage"/public/admin-console/*.js; do node --check "$f"; done
grep -Fq GITUS_PLATFORM_GUESTS_V1 "$stage/backend/server.production.js"
grep -Fq GITUS_PLATFORM_GUEST_CALLS_V1 "$stage/backend/livekit-calls.cjs"
grep -Fq GITUS_PLATFORM_GUEST_STREAM_V1 "$stage/backend/cparty-guests.cjs"
grep -Fq GITUS_PLATFORM_GUEST_ROUTES_V1 "$stage/src/App.tsx"
echo "[3/6] Building frontend in staging"
run bash -c 'cd "$1" && npm run build' _ "$stage"
test -s "$stage/dist/index.html"
test -s "$stage/dist/admin-console/guests.js"
grep -rlF 'Закрытый гостевой доступ' "$stage/dist/assets" --include="*.js" >/dev/null
if [[ -d "$APP/dist/assets" ]]; then cp -an "$APP/dist/assets/." "$stage/dist/assets/"; fi
if [[ -d "$stage/dist/sounds/socialbird" ]]; then find "$stage/dist/sounds" -type d -exec chmod 755 {} +; find "$stage/dist/sounds/socialbird" -type f -name "*.wav" -exec chmod 644 {} +; fi
chmod 755 "$stage/dist"
echo "[4/6] Activating server files and restarting API"
activated=1
for f in "${files[@]}"; do if [[ "$f" == public/admin-console ]]; then rm -rf "$APP/$f"; cp -a "$stage/$f" "$APP/$f"; else install -m 644 -o socialbird -g socialbird "$stage/$f" "$APP/$f"; fi; done
restarted=1; pm restart socialbird-api
healthy=0; for attempt in {1..30}; do if curl -fsS --max-time 3 http://127.0.0.1:5000/native-push/status >/dev/null 2>&1; then healthy=1; break; fi; sleep 1; done; [[ "$healthy" == 1 ]]
echo "[5/6] Verifying guest schema and anonymous access rejection"
status(){ curl -sS --max-time 10 -o /dev/null -w "%{http_code}" "$@"; }
code=$(status -X POST http://127.0.0.1:5000/guest/invite/check -H "Content-Type: application/json" -d '{"token":"invalid"}'); [[ "$code" == 404 ]]
code=$(status -X POST http://127.0.0.1:5000/guest/activate -H "Content-Type: application/json" -d '{}'); [[ "$code" == 400 ]]
code=$(status http://127.0.0.1:5000/guest/me); [[ "$code" == 401 ]]
code=$(status http://127.0.0.1:5000/admin/desktop/guest-invites); [[ "$code" == 401 || "$code" == 403 ]]
code=$(status -X POST http://127.0.0.1:5000/admin/desktop/guest-invites -H "Content-Type: application/json" -d '{}'); [[ "$code" == 401 || "$code" == 403 ]]
code=$(status http://127.0.0.1:5000/livekit/inbox); [[ "$code" == 401 || "$code" == 403 ]]
echo "[6/6] Activating verified web build"
mv "$APP/dist" "$backup/dist"; dist_moved=1; mv "$stage/dist" "$APP/dist"
curl -fsS --max-time 10 --resolve socialbird.ru:443:127.0.0.1 https://socialbird.ru/admin-console/guests.js | grep -q SBGuestAdmin
echo "GITUS_PLATFORM_GUESTS_OK: $ref"
echo "Backup: $backup"
echo "Existing accounts, chats, S3 and normal login preserved. Additive guest tables initialized. Test one invite from the admin console before wider distribution."

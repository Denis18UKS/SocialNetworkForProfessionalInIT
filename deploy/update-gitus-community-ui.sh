#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
APP=/opt/socialbird/current
[[ $EUID -eq 0 ]] || { echo "Run on VPS as root"; exit 1; }
cd "$APP"
for c in node npm sudo curl flock rsync git; do command -v "$c" >/dev/null || { echo "Missing $c"; exit 1; }; done
test -d dist; test -d node_modules
exec 9>/run/lock/socialbird-community-ui.lock
flock -n 9 || { echo "Community UI update already running"; exit 1; }
run(){ sudo -u socialbird "$@"; }
echo "[1/4] Checking prerequisites and fetching GITUS"
for f in src/pages/Users.tsx src/pages/Forum.tsx src/pages/Answers.tsx; do test -f "$f"; done
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
stage=$(mktemp -d /opt/socialbird/.update-community-ui.XXXXXXXX)
backup=$(mktemp -d /var/backups/socialbird-community-ui.XXXXXXXX)
chmod 700 "$backup"
files=(src/pages/Users.tsx src/pages/Forum.tsx src/pages/Answers.tsx)
for f in "${files[@]}"; do if [[ -e "$f" ]]; then mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; fi; done
activated=0; dist_moved=0
cleanup(){ local rc=$?; trap - EXIT; set +e; if ((rc!=0 && activated)); then for f in "${files[@]}"; do if [[ -e "$backup/$f" ]]; then cp -a "$backup/$f" "$APP/$f"; else rm -f "$APP/$f"; fi; done; if ((dist_moved)); then rm -rf "$APP/dist"; mv "$backup/dist" "$APP/dist"; fi; echo "Community UI update failed; restored $backup" >&2; fi; rm -rf "$stage"; exit "$rc"; }
trap cleanup EXIT
echo "[2/4] Applying frontend-only update in staging"
rsync -a --exclude /backend/ --exclude /node_modules/ --exclude /dist/ --exclude /.git/ --exclude /android-app/ --exclude /admin-desktop/ --exclude "/.update-*" --exclude "/.video-build.*" --exclude "/.apps-build.*" --exclude "/.livekit-*" "$APP/" "$stage/"
mkdir -p "$stage/src/components" "$stage/deploy"
for f in deploy/apply-gitus-community-ui.mjs; do run git show "$ref:$f" > "$stage/$f"; done
ln -s "$APP/node_modules" "$stage/node_modules"
chown -R socialbird:socialbird "$stage"
chmod 755 "$stage"
node --check "$stage/deploy/apply-gitus-community-ui.mjs"
run bash -c 'cd "$1" && node deploy/apply-gitus-community-ui.mjs' _ "$stage"
for f in src/pages/Users.tsx src/pages/Forum.tsx src/pages/Answers.tsx; do grep -Fq GITUS_COMMUNITY_UI_V1 "$stage/$f"; done
if grep -Fq "You must be logged in" "$stage/src/pages/Answers.tsx"; then echo "Legacy forum check still present" >&2; exit 1; fi
echo "[3/4] Building frontend before touching live files"
run bash -c 'cd "$1" && npm run build' _ "$stage"
test -s "$stage/dist/index.html"
grep -rlF "Для публикации необходимо войти в аккаунт" "$stage/dist/assets" --include="*.js" >/dev/null
if [[ -d "$APP/dist/assets" ]]; then cp -an "$APP/dist/assets/." "$stage/dist/assets/"; fi
if [[ -d "$stage/dist/sounds/socialbird" ]]; then find "$stage/dist/sounds" -type d -exec chmod 755 {} +; find "$stage/dist/sounds/socialbird" -type f -name "*.wav" -exec chmod 644 {} +; fi
chmod 755 "$stage/dist"
echo "[4/4] Activating frontend"
activated=1
for f in "${files[@]}"; do install -m 644 -o socialbird -g socialbird "$stage/$f" "$APP/$f"; done
mv "$APP/dist" "$backup/dist"; dist_moved=1; mv "$stage/dist" "$APP/dist"
curl -fsS --max-time 10 --resolve socialbird.ru:443:127.0.0.1 https://socialbird.ru/ >/dev/null
echo "GITUS_COMMUNITY_UI_OK: $ref"
echo "Backup: $backup"
echo "Frontend only. No API restart, no database, S3, LiveKit or account changes."

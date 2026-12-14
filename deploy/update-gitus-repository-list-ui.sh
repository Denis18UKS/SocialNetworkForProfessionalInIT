#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
APP=/opt/socialbird/current
[[ $EUID -eq 0 ]] || { echo "Run on VPS as root"; exit 1; }
cd "$APP"
for c in node npm sudo curl flock rsync git; do command -v "$c" >/dev/null || { echo "Missing $c"; exit 1; }; done
test -d dist; test -d node_modules
exec 9>/run/lock/socialbird-repository-list-ui.lock
flock -n 9 || { echo "Repository list update already running"; exit 1; }
run(){ sudo -u socialbird "$@"; }
echo "[1/4] Checking prerequisites and fetching GITUS"
for f in src/pages/MyProfile.tsx src/pages/UsersProfiles.tsx; do grep -Fq GITUS_REPO_VISIBILITY_V1 "$f" || { echo "Install the previous repository visibility update first: $f" >&2; exit 1; }; done
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
stage=$(mktemp -d /opt/socialbird/.update-repository-list-ui.XXXXXXXX)
backup=$(mktemp -d /var/backups/socialbird-repository-list-ui.XXXXXXXX)
chmod 700 "$backup"
files=(src/pages/MyProfile.tsx src/pages/UsersProfiles.tsx src/components/RepositoryListUI.tsx)
for f in "${files[@]}"; do if [[ -e "$f" ]]; then mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; fi; done
activated=0; dist_moved=0
cleanup(){ local rc=$?; trap - EXIT; set +e; if ((rc!=0 && activated)); then for f in "${files[@]}"; do if [[ -e "$backup/$f" ]]; then cp -a "$backup/$f" "$APP/$f"; else rm -f "$APP/$f"; fi; done; if ((dist_moved)); then rm -rf "$APP/dist"; mv "$backup/dist" "$APP/dist"; fi; echo "Repository UI update failed; restored $backup" >&2; fi; rm -rf "$stage"; exit "$rc"; }
trap cleanup EXIT
echo "[2/4] Applying frontend-only update in staging"
rsync -a --exclude /backend/ --exclude /node_modules/ --exclude /dist/ --exclude /.git/ --exclude /android-app/ --exclude /admin-desktop/ --exclude "/.update-*" --exclude "/.video-build.*" --exclude "/.apps-build.*" --exclude "/.livekit-*" "$APP/" "$stage/"
mkdir -p "$stage/src/components" "$stage/deploy"
for f in src/components/RepositoryListUI.tsx deploy/apply-gitus-repository-list-ui.mjs; do run git show "$ref:$f" > "$stage/$f"; done
ln -s "$APP/node_modules" "$stage/node_modules"
chown -R socialbird:socialbird "$stage"
chmod 755 "$stage"
node --check "$stage/deploy/apply-gitus-repository-list-ui.mjs"
run bash -c 'cd "$1" && node deploy/apply-gitus-repository-list-ui.mjs' _ "$stage"
for f in src/pages/MyProfile.tsx src/pages/UsersProfiles.tsx; do grep -Fq GITUS_REPOSITORY_LIST_UI_V2 "$stage/$f"; done
! grep -Fq "Публичный в SocialBird" "$stage/src/pages/MyProfile.tsx"
! grep -Fq "Скрыт в SocialBird</span>" "$stage/src/pages/MyProfile.tsx"
echo "[3/4] Building frontend before touching live files"
run bash -c 'cd "$1" && npm run build' _ "$stage"
test -s "$stage/dist/index.html"
grep -rlF "Фильтр видимости" "$stage/dist/assets" --include="*.js" >/dev/null
if [[ -d "$APP/dist/assets" ]]; then cp -an "$APP/dist/assets/." "$stage/dist/assets/"; fi
if [[ -d "$stage/dist/sounds/socialbird" ]]; then find "$stage/dist/sounds" -type d -exec chmod 755 {} +; find "$stage/dist/sounds/socialbird" -type f -name "*.wav" -exec chmod 644 {} +; fi
chmod 755 "$stage/dist"
echo "[4/4] Activating frontend"
activated=1
for f in "${files[@]}"; do install -m 644 -o socialbird -g socialbird "$stage/$f" "$APP/$f"; done
mv "$APP/dist" "$backup/dist"; dist_moved=1; mv "$stage/dist" "$APP/dist"
curl -fsS --max-time 10 --resolve socialbird.ru:443:127.0.0.1 https://socialbird.ru/ >/dev/null
echo "GITUS_REPOSITORY_LIST_UI_OK: $ref"
echo "Backup: $backup"
echo "Frontend only. No API restart, no database, S3, LiveKit or account changes."

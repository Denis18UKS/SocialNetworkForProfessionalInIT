#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
APP=/opt/socialbird/current
[[ $EUID -eq 0 ]] || { echo "Run on VPS as root";exit 1; }
cd "$APP"
exec 9>/run/lock/socialbird-cparty-poster-cards.lock
flock -n 9 || exit 1
run(){ sudo -u socialbird "$@"; }
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
stage=$(mktemp -d /opt/socialbird/.update-cparty-poster.XXXXXXXX)
backup=$(mktemp -d /var/backups/socialbird-cparty-poster.XXXXXXXX)
chmod 700 "$backup"
activated=0
cleanup(){ local rc=$?;trap - EXIT;set +e;if ((rc!=0 && activated));then cp -a "$backup/CinemaParty.tsx" "$APP/src/pages/CinemaParty.tsx";if [[ -d "$backup/dist" ]];then rm -rf "$APP/dist";mv "$backup/dist" "$APP/dist";fi;echo "Rolled back poster update: $backup" >&2;fi;rm -rf "$stage";exit "$rc"; }
trap cleanup EXIT
cp -a src/pages/CinemaParty.tsx "$backup/CinemaParty.tsx"
rsync -a --exclude /backend/ --exclude /node_modules/ --exclude /dist/ --exclude /.git/ --exclude /android-app/ --exclude /admin-desktop/ --exclude '/.update-*' --exclude '/.video-build.*' --exclude '/.livekit-*' --exclude '/.apps-build.*' "$APP/" "$stage/"
ln -s "$APP/node_modules" "$stage/node_modules"
mkdir -p "$stage/deploy"
run git show "$ref:deploy/apply-gitus-cparty-poster-cards.mjs" > "$stage/deploy/apply-gitus-cparty-poster-cards.mjs"
chown -R socialbird:socialbird "$stage"
chmod 755 "$stage"
run bash -c 'set -e;cd "$1"; node deploy/apply-gitus-cparty-poster-cards.mjs; npm run build' _ "$stage"
test -s "$stage/dist/index.html"
grep -rlF 'Постер не добавлен' "$stage/dist/assets" --include='*.js' >/dev/null
if [[ -d "$APP/dist/assets" ]]; then cp -an "$APP/dist/assets/." "$stage/dist/assets/";fi
if [[ -d "$stage/dist/sounds/socialbird" ]];then find "$stage/dist/sounds" -type d -exec chmod 755 {} +;find "$stage/dist/sounds/socialbird" -type f -name '*.wav' -exec chmod 644 {} +;fi
chmod 755 "$stage/dist"
activated=1
install -m 644 -o socialbird -g socialbird "$stage/src/pages/CinemaParty.tsx" "$APP/src/pages/CinemaParty.tsx"
mv "$APP/dist" "$backup/dist"
mv "$stage/dist" "$APP/dist"
curl -fsS --max-time 10 --resolve socialbird.ru:443:127.0.0.1 https://socialbird.ru/ >/dev/null
echo "GITUS_CPARTY_POSTER_CARDS_OK: $ref"
echo "Backup: $backup"

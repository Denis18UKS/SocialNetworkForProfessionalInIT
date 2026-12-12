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
pm() { sudo -u "$APP_USER" env PM2_HOME="$PM2_DIR" pm2 "$@"; }
backup="/var/backups/socialbird/gitus-$(date +%Y%m%d-%H%M%S)"
install -d -m 0700 "$backup"
new=(backend/video-archive.cjs src/components/VideoArchive.tsx src/lib/archive-upload.ts deploy/apply-gitus-archive.mjs)
touched=("${new[@]}" backend/socialbird-final-platform.js src/pages/CinemaParty.tsx src/components/ChatHistorySearch.tsx)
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

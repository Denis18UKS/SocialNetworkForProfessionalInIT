#!/usr/bin/env bash
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root"; exit 1; }
cd /opt/socialbird/current
run(){ sudo -u socialbird "$@"; }
echo "[1/4] Checking installed archive and fetching update"
test -f backend/video-archive.cjs
test -f src/components/VideoArchive.tsx
grep -Fq GITUS_ARCHIVE_V1 src/pages/CinemaParty.tsx
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
new=(src/lib/archive-upload.ts src/lib/archive-queue.ts src/components/VideoArchive.tsx src/components/GlobalArchiveUploads.tsx deploy/apply-gitus-background-uploads.mjs)
touched=("${new[@]}" src/App.tsx src/pages/CinemaParty.tsx)
backup=$(mktemp -d /var/backups/socialbird-archive-background.XXXXXXXX)
for f in "${touched[@]}"; do if [[ -e "$f" ]]; then mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; fi; done
if [[ -d dist ]]; then cp -a dist "$backup/dist"; fi
rollback(){ local rc=$?; trap - ERR; set +e; for f in "${touched[@]}"; do rm -f "$f"; if [[ -e "$backup/$f" ]]; then cp -a "$backup/$f" "$f"; fi; done; if [[ -d "$backup/dist" ]]; then rm -rf dist; cp -a "$backup/dist" dist; fi; echo "Background upload update failed. Restored: $backup" >&2; exit "$rc"; }
trap rollback ERR
echo "[2/4] Installing shared queue and global upload panel"
for f in "${new[@]}"; do run bash -c 'git show "$1:$2" > "$2.tmp" && mv "$2.tmp" "$2"' _ "$ref" "$f"; done
node --check deploy/apply-gitus-background-uploads.mjs
run node deploy/apply-gitus-background-uploads.mjs
grep -Fq GITUS_GLOBAL_ARCHIVE_UPLOADS_V2 src/App.tsx
grep -Fq GITUS_ARCHIVE_DEEP_LINK_V2 src/pages/CinemaParty.tsx
grep -Fq '@/lib/archive-queue' src/components/VideoArchive.tsx
grep -Fq '@/lib/archive-queue' src/components/GlobalArchiveUploads.tsx
echo "[3/4] Building frontend"
run npm run build
test -s dist/index.html
echo "[4/4] Verifying panel in built assets"
grep -rlF 'Фоновые загрузки видеоархива' dist/assets --include='*.js' >/dev/null
trap - ERR
echo "GITUS_BACKGROUND_UPLOADS_OK: $ref"
echo "Backup: $backup"
echo "Frontend only: API, S3 and LiveKit unchanged. Reload the page after finishing any active upload."

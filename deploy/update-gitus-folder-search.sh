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
new=(src/components/ArchiveFolderPicker.tsx deploy/apply-gitus-folder-search.mjs)
touched=("${new[@]}" src/components/VideoArchive.tsx)
backup=$(mktemp -d /var/backups/socialbird-folder-search.XXXXXXXX)
for f in "${touched[@]}"; do if [[ -e "$f" ]]; then mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; fi; done
if [[ -d dist ]]; then cp -a dist "$backup/dist"; fi
rollback(){ local rc=$?; trap - ERR; set +e; for f in "${touched[@]}"; do rm -f "$f"; if [[ -e "$backup/$f" ]]; then cp -a "$backup/$f" "$f"; fi; done; if [[ -d "$backup/dist" ]]; then rm -rf dist; cp -a "$backup/dist" dist; fi; echo "Folder search update failed. Restored: $backup" >&2; exit "$rc"; }
trap rollback ERR
echo "[2/4] Installing searchable folder selector"
for f in "${new[@]}"; do run bash -c 'git show "$1:$2" > "$2.tmp" && mv "$2.tmp" "$2"' _ "$ref" "$f"; done
node --check deploy/apply-gitus-folder-search.mjs
run node deploy/apply-gitus-folder-search.mjs
grep -Fq GITUS_ARCHIVE_FOLDER_SEARCH_V1 src/components/VideoArchive.tsx
echo "[3/4] Building frontend"
run npm run build
test -s dist/index.html
echo "[4/4] Verifying folder search in built assets"
grep -rlF 'Поиск папки...' dist/assets --include='*.js' >/dev/null
trap - ERR
echo "GITUS_FOLDER_SEARCH_OK: $ref"
echo "Backup: $backup"
echo "Frontend only: API, S3 and LiveKit unchanged. Reload the page after finishing any active upload."

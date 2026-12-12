#!/usr/bin/env bash
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root"; exit 1; }
cd /opt/socialbird/current
run(){ sudo -u socialbird "$@"; }
files=(src/components/VideoArchive.tsx src/lib/archive-upload.ts)
for f in "${files[@]}"; do test -f "$f" || { echo "Video archive is not installed: $f" >&2; exit 1; }; done
echo "[1/4] Fetching GITUS upload queue update"
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
install -d -m 0750 /var/backups/socialbird
backup=$(mktemp -d /var/backups/socialbird/gitus-queue.XXXXXXXX)
for f in "${files[@]}"; do mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; done
test -s dist/index.html
cp -a dist "$backup/dist"
rollback(){ rc=$?; trap - ERR; set +e; for f in "${files[@]}"; do cp -a "$backup/$f" "$f"; rm -f "$f.tmp"; done; rm -rf dist; cp -a "$backup/dist" dist; echo "GITUS queue failed; restored $backup" >&2; exit "$rc"; }
trap rollback ERR
echo "[2/4] Updating archive queue"
for f in "${files[@]}"; do run bash -c 'git show "$1:$2" > "$2.tmp" && mv "$2.tmp" "$2"' _ "$ref" "$f"; done
grep -Fq GITUS_ARCHIVE_BACKGROUND_QUEUE_V1 src/components/VideoArchive.tsx
grep -Fq authToken src/lib/archive-upload.ts
echo "[3/4] Building frontend"
run npm run build
test -s dist/index.html
echo "[4/4] Installed shared archive upload queue"
trap - ERR
echo "GITUS_ARCHIVE_QUEUE_OK: $ref"
echo "Backup: $backup"
echo "Finish existing uploads before refreshing browser. API and LiveKit unchanged."

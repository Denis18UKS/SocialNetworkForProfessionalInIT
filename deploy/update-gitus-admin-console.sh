#!/usr/bin/env bash
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root"; exit 1; }
cd /opt/socialbird/current
run(){ sudo -u socialbird "$@"; }
echo "[1/4] Fetching GITUS admin console"
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
stage=$(mktemp -d /tmp/socialbird-admin-console.XXXXXXXX)
chown socialbird:socialbird "$stage"
backup=$(mktemp -d /var/backups/socialbird-admin-console.XXXXXXXX)
touched=(src/App.tsx src/components/AppSidebar.tsx src/pages/admin/AdminConsole.tsx src/pages/admin/AdminUsers.tsx src/pages/admin/Moderation.tsx public/admin-console)
for f in "${touched[@]}"; do if [[ -e "$f" ]]; then mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; fi; done
if [[ -d dist ]]; then cp -a dist "$backup/dist"; fi
cleanup(){ rm -rf "$stage"; }
rollback(){ local rc=$?; trap - ERR; set +e; for f in "${touched[@]}"; do rm -rf "$f"; if [[ -e "$backup/$f" ]]; then mkdir -p "$(dirname "$f")"; cp -a "$backup/$f" "$f"; fi; done; if [[ -d "$backup/dist" ]]; then rm -rf dist; cp -a "$backup/dist" dist; fi; echo "Admin console update failed. Restored: $backup" >&2; exit "$rc"; }
trap cleanup EXIT
trap rollback ERR
sources=(admin-desktop/renderer/dialogs.js admin-desktop/main.cjs admin-desktop/preload.cjs admin-desktop/renderer/app.js admin-desktop/renderer/export.js admin-desktop/renderer/launcher.js admin-desktop/renderer/select.js admin-desktop/renderer/guests.js admin-desktop/renderer/cinema.js admin-desktop/renderer/styles.css admin-desktop/renderer/cinema.css admin-desktop/renderer/index.html admin-desktop/renderer/cinema.html admin-desktop/web/browser-bridge.js deploy/apply-cinema-format-normalization-v1.mjs deploy/apply-cinema-existing-normalize-v1.mjs deploy/apply-cinema-desktop-format-v1.mjs deploy/build-gitus-admin-console.mjs deploy/apply-gitus-admin-console.mjs)
for f in "${sources[@]}"; do
 run mkdir -p "$stage/$(dirname "$f")"
 run bash -c 'git show "$1:$2" > "$3/$2"' _ "$ref" "$f" "$stage"
done
echo "[2/4] Preparing the shared desktop/web renderer"
run bash -c 'cd "$1" && node deploy/apply-cinema-desktop-format-v1.mjs && node deploy/build-gitus-admin-console.mjs' _ "$stage"
for f in "$stage"/public/admin-console/*.js; do node --check "$f"; done
rm -rf public/admin-console
run cp -a "$stage/public/admin-console" public/admin-console
run node "$stage/deploy/apply-gitus-admin-console.mjs"
echo "[3/4] Building frontend"
run npm run build
test -s dist/index.html
test -s dist/admin-console/browser-bridge.js
test -s dist/admin-console/index.html
test -s dist/admin-console/select.js
test -s dist/admin-console/guests.js
! grep -Fq 'hover:bg-gray-50' src/pages/admin/AdminUsers.tsx
! grep -Fq 'hover:bg-gray-50' src/pages/admin/Moderation.tsx
grep -Fq 'browser-bridge.js' dist/admin-console/index.html
grep -Fq 'normalizeExistingCinemaVideo' dist/admin-console/cinema.js
echo "[4/4] Checking protected backend routes (without credentials)"
for route in /admin/desktop/stats /admin/v2/users /admin/desktop/cinema/titles /admin/exports; do
 code=$(curl -sS --max-time 10 -o /dev/null -w "%{http_code}" "http://127.0.0.1:5000$route")
 if [[ "$code" != 401 && "$code" != 403 ]]; then echo "Warning: $route returned $code; check the corresponding backend module before using it." >&2; fi
done
trap - ERR
echo "GITUS_ADMIN_CONSOLE_OK: $ref"
echo "Backup: $backup"
echo "Frontend only. Existing API, MySQL, S3 and LiveKit unchanged."

#!/usr/bin/env bash
set -Eeuo pipefail
cd /opt/socialbird/current
[[ $EUID -eq 0 ]] || { echo "Run as root"; exit 1; }
run(){ sudo -u socialbird "$@"; }
echo "[1/4] Fetching GITUS chat controls"
run git fetch origin +GITUS:refs/remotes/origin/GITUS
ref=$(run git rev-parse refs/remotes/origin/GITUS)
files=(src/components/ChatHistorySearch.tsx src/components/GitusDatePicker.tsx deploy/apply-gitus-chat-filters.mjs)
backup=$(mktemp -d /var/backups/socialbird-chat-filters.XXXXXXXX)
for f in "${files[@]}"; do if [[ -f "$f" ]]; then mkdir -p "$backup/$(dirname "$f")"; cp -a "$f" "$backup/$f"; fi; done
if [[ -d dist ]]; then cp -a dist "$backup/dist"; fi
rollback(){ rc=$?; trap - ERR; set +e; for f in "${files[@]}"; do rm -f "$f"; if [[ -f "$backup/$f" ]]; then cp -a "$backup/$f" "$f"; fi; done; if [[ -d "$backup/dist" ]]; then rm -rf dist; cp -a "$backup/dist" dist; fi; echo "Build/install failed, restored backup: $backup" >&2; exit "$rc"; }
trap rollback ERR
echo "[2/4] Installing select and calendar"
for f in src/components/GitusDatePicker.tsx deploy/apply-gitus-chat-filters.mjs; do
  run bash -c 'git show "$1:$2" > "$2.tmp" && mv "$2.tmp" "$2"' _ "$ref" "$f"
done
node --check deploy/apply-gitus-chat-filters.mjs
run node deploy/apply-gitus-chat-filters.mjs
grep -Fq GITUS_CHAT_FILTERS_V3 src/components/ChatHistorySearch.tsx
test "$(grep -c '<GitusDatePicker ' src/components/ChatHistorySearch.tsx)" -eq 2
if grep -Eq '<select\b|type="date"' src/components/ChatHistorySearch.tsx; then echo "Native controls remain"; false; fi
echo "[3/4] Building frontend"
run npm run build
test -s dist/index.html
echo "[4/4] Installed chat sender select and two calendars"
trap - ERR
echo "GITUS_CHAT_FILTERS_OK: $ref"
echo "Backup: $backup"
echo "Refresh browser with Ctrl+F5. API and LiveKit were not restarted."
